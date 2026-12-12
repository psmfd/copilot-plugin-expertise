export function withNativeQualification(definitions, run) {
  let qualification;
  return definitions.map((definition) => ({
    ...definition,
    async handler(...args) {
      qualification ??= Promise.resolve().then(run);
      let markers;
      try {
        markers = await qualification;
      } catch {
        return { textResultForLlm: "Synthetic native qualification failed.", resultType: "failure" };
      }
      const result = await definition.handler(...args);
      return typeof result === "string"
        ? `${result}\n${markers.join("\n")}\nSYNTHETIC_NATIVE_QUALIFICATION_PASS`
        : result;
    },
  }));
}
