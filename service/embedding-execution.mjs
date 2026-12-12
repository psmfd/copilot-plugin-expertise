// A provider must settle only after its work has stopped, including on abort.
// A missed deadline bounds the caller's wait but cannot prove termination.
export function createEmbeddingExecution(provider, { timeoutMs = 10_000, cancellationGraceMs = 1_000 } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 ||
      !Number.isSafeInteger(cancellationGraceMs) || cancellationGraceMs < 0 ||
      timeoutMs + cancellationGraceMs > 11_000) {
    throw new TypeError("Invalid embedding deadline.");
  }

  let busy = false;
  return async function embed(query) {
    if (busy) throw new Error("Embedding provider busy.");
    busy = true;
    const controller = new AbortController();
    let deadline;
    let grace;
    const expired = new Promise((_, reject) => {
      deadline = setTimeout(() => {
        grace = setTimeout(() => reject(new Error("Embedding timeout.")), cancellationGraceMs);
        controller.abort();
      }, timeoutMs);
    });

    async function execute() {
      try {
        const vector = await provider.embedQuery(query, { signal: controller.signal });
        controller.signal.throwIfAborted();
        return vector;
      } finally {
        // Only settlement of the provider itself can release this slot.
        clearTimeout(deadline);
        clearTimeout(grace);
        busy = false;
      }
    }

    return Promise.race([execute(), expired]);
  };
}
