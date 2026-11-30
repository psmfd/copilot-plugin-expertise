// Installed only in a disposable qualification profile by host-boundary.py.
import { joinSession } from "@github/copilot-sdk/extension";

async function inspect(method) {
  if (typeof method !== "function") return { state: "unsupported" };
  try {
    return { state: "observed", result: await method() };
  } catch {
    return { state: "refused" };
  }
}

const session = await joinSession({
  tools: [{
    name: "inspect_expertise_boundary",
    description: "Report read-only host capability checks for this disposable test.",
    parameters: { type: "object", additionalProperties: false, properties: {} },
    handler: async () => {
      const sandbox = session.rpc?.sandbox;
      const [effective, enforcement, inventory] = await Promise.all([
        inspect(sandbox?.getState),
        inspect(sandbox?.getEnforcementStatus),
        inspect(session.rpc?.tools?.getCurrentMetadata),
      ]);
      return JSON.stringify({
        effectivePolicy: effective.state,
        sandboxEnabled: effective.result?.config?.enabled ?? null,
        bypassAllowed: effective.result?.config?.allowBypass ?? null,
        deniedPathCount: effective.result?.config?.userPolicy?.filesystem?.deniedPaths?.length ?? null,
        disabledForSession: effective.result?.disabledForSession ?? null,
        managedEnforcement: enforcement.state,
        required: enforcement.result?.required ?? null,
        blocked: enforcement.result?.blocked ?? null,
        toolMetadata: inventory.state,
        tools: inventory.result?.tools?.map((tool) => tool.name ?? tool.id).filter(Boolean).sort() ?? null,
      });
    },
  }],
});
