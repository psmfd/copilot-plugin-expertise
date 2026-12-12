export function withNativeQualification(definitions, client, run) {
  let qualification;
  let invalidated = false;
  const failure = () => ({ textResultForLlm: "Synthetic native qualification failed.", resultType: "failure" });

  async function qualify() {
    const markers = [];
    await run(await client.qualificationContext(), (marker) => markers.push(marker));
    return markers;
  }

  return definitions.map((definition) => ({
    ...definition,
    async handler(...args) {
      if (invalidated) return failure();
      let markers;
      try {
        qualification ??= qualify();
        markers = await qualification;
        // Recheck after the asynchronous probe and on every cached use.
        await client.qualificationContext();
      } catch {
        invalidated = true;
        return failure();
      }
      if (invalidated) return failure();
      const result = await definition.handler(...args);
      return typeof result === "string"
        ? `${result}\n${markers.join("\n")}\nSYNTHETIC_NATIVE_QUALIFICATION_PASS`
        : result;
    },
  }));
}
