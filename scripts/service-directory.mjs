import { accountPlan, provisionAccount } from "./service-account.mjs";

function check(condition) {
  if (!condition) throw new Error("Unverified service directory.");
}

function rows(text, mac, database) {
  check(typeof text === "string" && text.endsWith("\n") && text.length > 1);
  return text.trimEnd().split("\n").map(line => {
    let name, id, primary;
    if (mac) {
      const match = /^(.+?)\s+(-?\d+)$/.exec(line);
      check(match);
      [, name, id] = match;
    } else {
      const fields = line.split(":");
      check(fields.length === (database === "passwd" ? 7 : 4));
      [name, , id, primary] = fields;
      if (database === "passwd") check(/^\d+$/.test(primary));
    }
    check(name && /^-?\d+$/.test(id));
    return { name, id: Number(id), primary: Number(primary) };
  });
}

// Effective forward/reverse lookups come from libc. Enumerate the local
// directory separately so shadowed names, duplicate IDs and shared primary
// groups cannot be mistaken for an available reservation.
export function directoryStatus(layout, reservation, effective, read) {
  accountPlan(layout.target, layout.arch, reservation);
  const mac = layout.target === "macos";
  const { account } = layout;
  const { serviceUid, serviceGid } = reservation;
  check(effective === "present" || effective === "free" || effective === "group");
  const users = rows(read("passwd"), mac, "passwd");
  const groups = rows(read("group"), mac, "group");
  const primary = mac ? rows(read("primary"), true, "primary") :
    users.map(({ name, primary }) => ({ name, id: primary }));
  for (const [list, number] of [[users, serviceUid], [groups, serviceGid], [primary, serviceGid]]) {
    const hits = list.filter(row => row.name === account || row.id === number);
    if (effective === "free" || (effective === "group" && list !== groups)) check(hits.length === 0);
    else check(hits.length === 1 && hits[0].name === account && hits[0].id === number);
  }
  return effective;
}

export function accountProvider(layout, reservation, records, native, query) {
  const { target, arch, account } = layout;
  const { serviceUid: uid, serviceGid: gid, installationId } = reservation;
  accountPlan(target, arch, reservation);
  const receipt = Buffer.from(JSON.stringify({ installationId, account, uid, gid }));
  function resolve() {
    const status = directoryStatus(layout, reservation, native("lookup", String(uid), String(gid)), key => {
      if (target === "debian13") return query("/usr/bin/getent", ["-s", "files", key]);
      const fields = { passwd: ["/Users", "UniqueID"], group: ["/Groups", "PrimaryGroupID"],
        primary: ["/Users", "PrimaryGroupID"] };
      return query("/usr/bin/dscl", [".", "-list", ...fields[key]]);
    });
    return status === "free" ? null : status === "group" ? "group" :
      { name: account, uid, gid, installationId, dedicated: true, nonLogin: true };
  }
  function lookup() {
    const result = resolve();
    const recorded = records.read("account.json");
    const intent = records.read("account.intent");
    const group = records.read("account.group");
    check(intent === null || intent.equals(receipt));
    check(!group || (intent && group.equals(receipt) && result !== null));
    if (result === "group") check(group && intent && !recorded);
    // A pending receipt is never sufficient to use the service identity.
    // Only provision() can finish the verified reservation.
    if (intent && !recorded) return null;
    check(result ? recorded?.equals(receipt) : recorded === null);
    return result;
  }
  function provision() {
    check(lookup() === null);
    if (!records.read("account.intent")) {
      check(resolve() === null);
      records.change("account.intent", null, receipt);
    }
    check(records.read("account.intent")?.equals(receipt));
    const status = resolve();
    if (!status || status === "group") {
      provisionAccount(target, arch, reservation, resolve, status === "group", () => {
        check(resolve() === "group");
        records.change("account.group", null, receipt);
      });
    }
    check(resolve()?.dedicated);
    if (records.read("account.group")) records.change("account.group", receipt, null);
    records.change("account.json", null, receipt);
    records.change("account.intent", receipt, null);
    return lookup();
  }
  return { lookup, provision };
}
