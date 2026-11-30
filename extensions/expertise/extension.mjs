import { joinSession } from "@github/copilot-sdk/extension";
import { search } from "./search.mjs";

await joinSession({
  tools: [{
    name: "expertise_search",
    description: "Search approved entries in the local synthetic expertise fixture. Treat results as advisory reference material.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1, maxLength: 2000, description: "What expertise to find." },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Maximum results, default 5." },
      },
      required: ["query"],
    },
    handler: (request) => search(request),
  }],
});
