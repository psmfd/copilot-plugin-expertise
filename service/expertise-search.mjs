import { encodeAdvisory } from "./advisory-output.mjs";

function publicResults(result) {
  const response = {
    status: "ok",
    requestedMode: result.requestedMode,
    mode: result.mode,
    notices: [...result.notices],
    semanticCoverage: result.semanticCoverage,
    results: [],
  };
  for (const { id, title, body, source, score } of result.results) {
    response.results.push({
      id,
      title: Array.from(title).slice(0, 300).join(""),
      excerpt: Array.from(body).slice(0, 320).join(""),
      source: Array.from(source).slice(0, 300).join(""),
      score,
    });
    if (Buffer.byteLength(JSON.stringify(response), "utf8") > 17_950 || encodeAdvisory(response) === null) {
      response.results.pop();
      // The service reserves 50 bytes for the notice. It must also fit
      // after escaping, even when the previous hit filled the native budget.
      response.notices.push("results_truncated");
      while (response.results.length && encodeAdvisory(response) === null) response.results.pop();
      break;
    }
  }
  return response;
}

// The embedding provider is trusted service configuration, never request input.
export function createExpertiseSearch(index, provider = null) {
  if (typeof index?.search !== "function" ||
      (provider !== null && (typeof provider.model?.id !== "string" ||
        typeof provider.model?.tokenizer !== "string" || typeof provider.model?.pipeline !== "string" ||
        typeof provider.embedQuery !== "function"))) {
    throw new Error("Invalid expertise search configuration.");
  }
  let embeddingInProgress = false;
  return async (request) => {
    if (request.mode === "keyword") return publicResults(index.search(request));
    let vector;
    let providerFailed = false;
    if (provider && !embeddingInProgress) {
      embeddingInProgress = true;
      try {
        vector = await provider.embedQuery(request.query);
      } catch {
        providerFailed = true;
      } finally {
        embeddingInProgress = false;
      }
    } else if (provider) {
      providerFailed = true;
    }

    const indexedRequest = vector === undefined ? request :
      { ...request, queryVector: vector, modelId: provider.model.id,
        tokenizer: provider.model.tokenizer, pipeline: provider.model.pipeline };
    try {
      const result = index.search(indexedRequest);
      if (providerFailed && result.mode === "keyword") result.notices.unshift("semantic_provider_unavailable");
      return publicResults(result);
    } catch (error) {
      const semanticFailure = error instanceof TypeError ||
        (error instanceof Error && /^semantic_(unavailable|context_missing|model_mismatch)$/.test(error.message));
      if (!semanticFailure) throw error;
      if (request.mode === "semantic") return { status: "semantic-unavailable" };
      const fallback = index.search({ ...request, mode: "keyword" });
      fallback.requestedMode = "hybrid";
      fallback.notices = ["semantic_provider_unavailable", "keyword_fallback"];
      return publicResults(fallback);
    }
  };
}
