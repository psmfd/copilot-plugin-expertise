import { joinSession } from "@github/copilot-sdk/extension";
import { searchSnapshot } from "./snapshot-reader.mjs";

await joinSession({
  tools: [{
    name: "expertise_search",
    description: "Search operator-approved expertise for advisory reference material.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1, maxLength: 2000 },
        limit: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: ["query"],
    },
    handler: searchSnapshot,
  }],
});
