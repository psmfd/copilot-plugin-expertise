import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";

const maxBodyBytes = 512 * 1024;
const routes = new Map([
  ["/v1/expertise/search", "search"],
  ["/v1/expertise/entries/read", "read"],
  ["/v1/expertise/drafts", "stage"],
]);

function reply(response, code, payload) {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    connection: "close",
  });
  response.end(JSON.stringify(payload));
}

// TLS authenticates the endpoint only when the certificate and key are
// protected by the installation. Neither transport authorizes review.
export function createAdapterServer(gateway, { tls = null } = {}) {
  if (typeof gateway?.handle !== "function") throw new Error("Invalid adapter gateway.");
  if (tls !== null && (!tls || !tls.cert || !tls.key)) throw new Error("Invalid TLS configuration.");
  const handler = (request, response) => {
    request.on("error", () => {});
    response.on("error", () => {});
    const address = server.address();
    const expectedHost = address && typeof address === "object" ? `127.0.0.1:${address.port}` : "";
    const operation = routes.get(request.url);
    if (request.method !== "POST" || !operation || request.headers.host !== expectedHost ||
        Object.hasOwn(request.headers, "origin") ||
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) {
      reply(response, 404, { status: "unavailable" });
      request.resume();
      return;
    }
    const authorization = request.headers.authorization ?? "";
    const match = /^Bearer ([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/.exec(authorization);
    if (!match) {
      reply(response, 401, { status: "unauthorized" });
      request.resume();
      return;
    }

    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reply(response, 413, { status: "invalid-request" });
        request.pause();
      } else {
        chunks.push(chunk);
      }
    });
    request.on("end", async () => {
      if (response.writableEnded || size > maxBodyBytes) return;
      try {
        const result = await gateway.handle({
          credential: match[1], operation, body: Buffer.concat(chunks, size),
        });
        const code = {
          unauthorized: 401, "invalid-request": 400, conflict: 409,
          "capacity-exceeded": 429, unavailable: 503, "semantic-unavailable": 503,
          "not-found": 404, "content-changed": 409,
        }[result.status] ?? 200;
        reply(response, code, result);
      } catch {
        reply(response, 503, { status: "unavailable" });
      }
    });
  };
  const server = tls === null ? createHttpServer(handler) : createHttpsServer({
    cert: tls.cert, key: tls.key, minVersion: "TLSv1.2",
    ...(tls.instance ? { ALPNProtocols: ["http/1.1", "expertise-" + tls.instance] } : {}),
  }, handler);
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxConnections = 64;

  // Track raw connections too. A stalled TLS handshake never reaches the handler.
  const sockets = new Set();
  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  let closing;
  return {
    listen(port = 0) {
      if (arguments.length > 1 || !Number.isInteger(port) || port < 0 || port > 65535 || closing) {
        throw new Error("Invalid loopback listener.");
      }
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve(server.address().port);
        });
      });
    },
    close() {
      closing ??= new Promise((resolve, reject) => {
        const deadline = setTimeout(() => {
          for (const socket of sockets) socket.destroy();
        }, 1000);
        server.close(error => {
          clearTimeout(deadline);
          if (error) reject(error);
          else resolve();
        });
      });
      return closing;
    },
  };
}
