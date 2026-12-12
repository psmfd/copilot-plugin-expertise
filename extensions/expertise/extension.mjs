import { search } from "./search.mjs";
import { syntheticServiceClient } from "./service-config.mjs";
import { createServiceToolDefinitions } from "./service-tools.mjs";
import { dirname, join } from "node:path";

if (Object.hasOwn(process.env, "COPILOT_EXPERTISE_SYNTHETIC_CONFIG")) {
  const client = await syntheticServiceClient(process.env.COPILOT_EXPERTISE_SYNTHETIC_CONFIG);
  const { joinSession } = await import("@microsoft/copilot-sdk/extension");
  let definitions = createServiceToolDefinitions(client);
  if (process.env.COPILOT_EXPERTISE_SYNTHETIC_QUALIFY === "1") {
    const { withNativeQualification } = await import("./native-qualification.mjs");
    const { probe } = await import("../../tests/service-proxy-qualification.mjs");
    const fixture = join(dirname(process.env.COPILOT_EXPERTISE_SYNTHETIC_CONFIG), "workspace", "runtime.json");
    definitions = withNativeQualification(definitions, async () => {
      const markers = [];
      await probe(fixture, undefined, (marker) => markers.push(marker));
      return markers;
    });
  }
  await joinSession({ tools: { definitions } });
} else {
  const { joinSession } = await import("@github/copilot-sdk/extension");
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
}
