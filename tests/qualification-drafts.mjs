import { DatabaseSync } from "node:sqlite";
import { createDraftStore } from "../service/draft-store.mjs";

// Only the synthetic launcher installs this store. The pinned client serializes
// the envelope with JSON.stringify. Preserve the inner bytes for Form B checks.
const prefix = Buffer.from('{"qualification":');

export function createQualificationDraftStore(db, policy) {
  const operational = createDraftStore(db, policy);
  return {
    stage(bytes, adapter) {
      if (!bytes.subarray(0, prefix.length).equals(prefix) || bytes.at(-1) !== 0x7d) {
        return operational.stage(bytes, adapter);
      }
      const disposable = new DatabaseSync(":memory:");
      try {
        return createDraftStore(disposable, policy).stage(bytes.subarray(prefix.length, -1), adapter);
      } finally {
        disposable.close();
      }
    },
  };
}
