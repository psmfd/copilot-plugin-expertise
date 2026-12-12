import { X509Certificate } from "node:crypto";
import { request as httpRequest } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { checkServerIdentity, connect as tlsConnect } from "node:tls";

const routes = Object.freeze({
  search: "/v1/expertise/search", read: "/v1/expertise/entries/read", stage: "/v1/expertise/drafts",
});
const MAX_RESPONSE = 32_768;
const MAX_REQUEST = 512 * 1024;
const credentialPattern = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/;
const diagnosticCodes = new Set([
  "EPERM", "EACCES", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH",
  "PROXY_REFUSED", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SERVICE_CERTIFICATE_MISMATCH",
]);

function unavailable(cause) {
  const error = new Error("Expertise service unavailable.");
  if (diagnosticCodes.has(cause?.code)) error.code = cause.code;
  if (error.code === "PROXY_REFUSED" && Number.isInteger(cause.proxyStatusCode) &&
      cause.proxyStatusCode >= 100 && cause.proxyStatusCode <= 599) {
    error.proxyStatusCode = cause.proxyStatusCode;
  }
  return error;
}

function localProxy(value) {
  if (value === null) return null;
  try {
    const url = new URL(value);
    if (typeof value !== "string" || value.length > 1024 || url.protocol !== "http:" ||
        !["127.0.0.1", "[::1]"].includes(url.hostname) || !url.port || Number(url.port) < 1 ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error();
    }
    return { hostname: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port) };
  } catch {
    throw new Error("Invalid adapter configuration.");
  }
}

// The certificate must be provisioned from a protected installation, not
// obtained from the endpoint or from an adapter request.
export function createPinnedAdapterClient({ port, certificate, credential, proxyUrl = null, timeoutMs = 15_000 }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof certificate !== "string" || certificate.length > 16_384 ||
      typeof credential !== "string" || !credentialPattern.test(credential) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15_000) {
    throw new Error("Invalid adapter configuration.");
  }
  let pinned;
  try { pinned = new X509Certificate(certificate).raw; } catch { throw new Error("Invalid adapter configuration."); }
  const proxy = localProxy(proxyUrl);

  return {
    async invoke(operation, payload) {
      if (!Object.hasOwn(routes, operation) || !payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("Invalid adapter request.");
      }
      let body;
      try { body = Buffer.from(JSON.stringify(payload)); } catch { throw new Error("Invalid adapter request."); }
      if (body.length > MAX_REQUEST) throw new Error("Invalid adapter request.");
      return new Promise((resolve, reject) => {
        let settled = false;
        let request;
        let tunnel;
        let agent;
        const sockets = new Set();
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          request?.destroy();
          tunnel?.destroy();
          agent?.destroy();
          for (const socket of sockets) socket.destroy();
          if (error) reject(unavailable(error));
          else resolve(result);
        };
        const fail = (error = {}) => finish(error);
        const deadline = setTimeout(() => fail({ code: "ETIMEDOUT" }), timeoutMs);
        const tlsOptions = {
          servername: "localhost", ca: certificate, rejectUnauthorized: true, minVersion: "TLSv1.2",
          checkServerIdentity(_host, cert) {
            const error = checkServerIdentity("localhost", cert);
            if (error) return error;
            if (!cert.raw || !Buffer.from(cert.raw).equals(pinned)) {
              return Object.assign(new Error("Service certificate mismatch."), { code: "SERVICE_CERTIFICATE_MISMATCH" });
            }
          },
        };
        if (proxy) {
          agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
          agent.createConnection = (_options, callback) => {
            tunnel = httpRequest({
              ...proxy, method: "CONNECT", path: `127.0.0.1:${port}`, agent: false, maxHeaderSize: 8192,
              headers: { host: `127.0.0.1:${port}` },
            });
            tunnel.once("connect", (response, socket, head) => {
              sockets.add(socket);
              if (settled || response.statusCode !== 200 || head.length) {
                socket.destroy();
                return fail({ code: "PROXY_REFUSED", proxyStatusCode: response.statusCode });
              }
              // Only verified end-to-end TLS may carry the adapter credential.
              const secure = tlsConnect({ ...tlsOptions, socket });
              sockets.add(secure);
              secure.once("error", fail);
              secure.once("secureConnect", () => {
                if (settled) secure.destroy();
                else callback(null, secure);
              });
            });
            tunnel.once("response", (response) => {
              response.destroy();
              fail({ code: "PROXY_REFUSED", proxyStatusCode: response.statusCode });
            });
            tunnel.once("error", fail);
            tunnel.end();
          };
        }
        request = httpsRequest({
          hostname: "127.0.0.1", port, ...tlsOptions, path: routes[operation], method: "POST",
          agent: agent ?? false,
          headers: {
            "content-type": "application/json",
            "content-length": body.length,
            authorization: `Bearer ${credential}`,
          },
        }, (response) => {
          let size = 0;
          const chunks = [];
          response.on("error", fail);
          response.on("data", (chunk) => {
            size += chunk.length;
            if (size > MAX_RESPONSE) { response.destroy(); fail(); }
            else chunks.push(chunk);
          });
          response.on("end", () => {
            if (size > MAX_RESPONSE) return fail();
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail();
              finish(null, parsed);
            } catch { fail(); }
          });
          response.on("aborted", fail);
        });
        request.on("error", fail);
        request.end(body);
      });
    },
  };
}
