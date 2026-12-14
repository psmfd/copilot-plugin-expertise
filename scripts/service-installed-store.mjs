import { exactKeys, parseMetadata } from "../service/installation-manifest.mjs";
import { parseServiceConfig } from "../service/service-config.mjs";

const selection = "service-config.json";
const upgrade = selection + ".upgrade";
const removal = selection + ".removing";
const encode = value => Buffer.from(JSON.stringify(value));
function check(ok) {
  if (!ok) throw new Error("Invalid installed transaction.");
}
function same(a, b) {
  check(encode(a).equals(encode(b)));
}

// The native backend compares exact previous bytes and syncs each publication.
// A failed operation leaves its upgrade or removal marker for a verified retry.
export function installedStore(records, generations) {
  function config(name) {
    const data = records.read(name);
    return data === null ? null : parseServiceConfig(data);
  }
  const current = () => config(selection);
  const removing = () => config(removal);
  function pending() {
    const bytes = records.read(upgrade);
    if (bytes === null) return null;
    const value = parseMetadata(bytes, 16384);
    check(exactKeys(value, ["previous", "next", "resume"]) && typeof value.resume === "boolean");
    const { previous, next } = value;
    parseServiceConfig(encode(previous));
    parseServiceConfig(encode(next));
    check(previous.generation !== next.generation);
    return value;
  }
  function begin(layout, previous, next, resume) {
    same(current(), previous);
    const marker = { previous, next, resume };
    records.change(upgrade, null, encode(marker));
    same(pending(), marker);
  }
  function select(layout, previous, next) {
    same(current(), previous);
    if (previous) {
      const marker = pending();
      same(marker.previous, previous);
      same(marker.next, next);
    }
    generations.verify(layout, next);
    records.change(selection, previous ? encode(previous) : null, encode(next));
    same(current(), next);
  }
  function finish(layout, next) {
    const marker = pending();
    same(marker.next, next);
    same(current(), next);
    generations.verify(layout, next);
    check(marker.previous.generation !== next.generation);
    generations.retire(layout, marker.previous);
    records.change(upgrade, encode(marker), null);
  }
  function remove(layout, record, removeBootstrap) {
    if (!removing()) {
      same(current(), record);
      generations.verify(layout, record);
      records.withdraw(encode(record));
    }
    check(current() === null);
    same(removing(), record);
    removeBootstrap();
    generations.retire(layout, record);
    records.change(removal, encode(record), null);
  }
  async function exclusive(action) {
    records.lock();
    try { records.reconcile?.(); return await action(); }
    finally { records.unlock(); }
  }
  return Object.freeze({ ...generations, current, removing, pending, begin, select, finish, remove, exclusive });
}
