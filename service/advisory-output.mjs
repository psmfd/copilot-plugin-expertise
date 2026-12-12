// Bound the escaped JSON inside the native advisory delimiters.
export function encodeAdvisory(value) {
  const encoded = JSON.stringify(value).replaceAll("<", "\\u003c");
  return Buffer.byteLength(encoded, "utf8") <= 24_000 ? encoded : null;
}
