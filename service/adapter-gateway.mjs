import { TextDecoder } from "node:util";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function searchRequest(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 16_384) return null;
  try {
    const request = JSON.parse(decoder.decode(bytes));
    if (!request || typeof request !== "object" || Array.isArray(request) ||
        Object.keys(request).some((key) => !["query", "limit", "mode"].includes(key)) ||
        typeof request.query !== "string" || !request.query.trim() ||
        [...request.query].length > 2000 || /[\p{Cc}\p{Cs}]/u.test(request.query) ||
        (Object.hasOwn(request, "limit") &&
          (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 10)) ||
        (Object.hasOwn(request, "mode") && !["hybrid", "keyword", "semantic"].includes(request.mode))) {
      return null;
    }
    return { query: request.query, limit: request.limit ?? 5, mode: request.mode ?? "hybrid" };
  } catch {
    return null;
  }
}

function readRequest(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 4096) return null;
  try {
    const request = JSON.parse(decoder.decode(bytes));
    if (!request || typeof request !== "object" || Array.isArray(request) ||
        Object.keys(request).some((key) => !["id", "component", "offset", "contentHash"].includes(key)) ||
        typeof request.id !== "string" || !request.id.trim() || request.id.length > 256 ||
        !request.id.isWellFormed() || /[\p{Cc}\p{Cs}]/u.test(request.id) ||
        (Object.hasOwn(request, "component") && !["body", "metadata"].includes(request.component)) ||
        (Object.hasOwn(request, "offset") &&
          (!Number.isSafeInteger(request.offset) || request.offset < 0 || request.offset > 512 * 1024)) ||
        (Object.hasOwn(request, "contentHash") &&
          (typeof request.contentHash !== "string" || !/^[0-9a-f]{64}$/.test(request.contentHash))) ||
        (request.offset > 0 && !Object.hasOwn(request, "contentHash"))) {
      return null;
    }
    return request;
  } catch {
    return null;
  }
}

// The transport must bound input and obtain credentials without logging them.
export function createAdapterGateway({ authorizer, drafts, search, read = null }) {
  if (typeof authorizer?.authorize !== "function" || typeof drafts?.stage !== "function" ||
      typeof search !== "function" || (read !== null && typeof read !== "function")) {
    throw new Error("Invalid adapter gateway configuration.");
  }
  return {
    async handle({ credential, operation, body } = {}) {
      try {
        const scope = operation === "search" || operation === "read" ? "expertise:search" :
          operation === "stage" ? "expertise:stage" : null;
        if (!scope) return { status: "unauthorized" };
        const adapter = authorizer.authorize(credential, scope);
        if (!adapter) return { status: "unauthorized" };
        if (operation === "stage") return drafts.stage(body, adapter);
        if (operation === "read") {
          if (!read) return { status: "unavailable" };
          const request = readRequest(body);
          if (!request) return { status: "invalid-request" };
          try { return await read(request); } catch (error) {
            if (error instanceof TypeError) return { status: "invalid-request" };
            throw error;
          }
        }
        const request = searchRequest(body);
        if (!request) return { status: "invalid-request" };
        return await search(request);
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}
