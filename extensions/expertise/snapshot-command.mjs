import { readSync } from "node:fs";
import { TextDecoder } from "node:util";
import { searchSnapshot, searchSnapshotForEditor } from "../plugin/extensions/expertise/snapshot-reader.mjs";

const input = Buffer.alloc(16_385);
let size = 0;
try {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !["standalone", "editor"].includes(mode) || process.stdin.isTTY) {
    throw new Error();
  }
  while (size < input.length) {
    const count = readSync(0, input, size, input.length - size);
    if (!count) break;
    size += count;
  }
  if (size === input.length) throw new Error();
  const request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.subarray(0, size)));
  const search = mode === "editor" ? searchSnapshotForEditor : searchSnapshot;
  const result = await search(request);
  if (typeof result === "string") {
    console.log(result);
  } else {
    console.error(result.textResultForLlm);
    process.exitCode = 1;
  }
} catch {
  console.error("Supply one UTF-8 JSON search request on standard input.");
  process.exitCode = 2;
}
