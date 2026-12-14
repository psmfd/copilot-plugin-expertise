import { createHash, randomUUID } from "node:crypto";
import { disposableSigner } from "./service-signing-fixture.mjs";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync, unlinkSync, readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { platformBootstrap } from "../scripts/service-macos-bootstrap.mjs";
import { localAdminFiles } from "../scripts/service-admin-files.mjs";
import { probeReadiness } from "../scripts/service-state-worker.mjs";
import { offlineState } from "../scripts/service-admin-state.mjs";
import { startLifecycle } from "../service/lifecycle.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { runtimePaths } from "../service/runtime-verification.mjs";
import { qualificationIdentities } from "./service-proxy-qualification.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function fixture(t, port = 34219, target = "macos", arch = "arm64") {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "admin-test-"));
  const anchor = join(base, "destination");
  mkdirSync(anchor, { mode: 0o700 });
  const layout = platformLayout(target, arch);
  const paths = Object.fromEntries(["configuration", "generations", "state", "temporary", "key", "certificate", "database"]
    .map(key => [key, join(anchor, layout[key])]));
  const reservation = { installationId: randomUUID(), serviceUid: 812, serviceGid: 813, port };
  const account = { name: layout.account, uid: 812, gid: 813, installationId: reservation.installationId,
    dedicated: true, nonLogin: true };
  const signing = disposableSigner();
  const { signManifest, publicKey } = signing;
  const policy = { anchor, installerUid: process.getuid(), inspectAcl: () => true };
  const actions = [];
  let service;
  t.after(async () => {
    await service?.close();
    rmSync(base, { recursive: true, force: true });
  });

  const platform = {
    account: null,
    supervisor: "absent",
    inspectStop() {
      return { account: this.account, supervisor: this.supervisor };
    },
    inspect(_, __, command) {
      const state = service ? "ready" : existsSync(paths.state)
        ? offlineState(paths, policy, reservation.installationId,
          command === "uninstall" ? "inspect-removal" : "inspect") : "absent";
      return { account: this.account, state, supervisor: this.supervisor };
    },
    provision() {
      actions.push("provision");
      this.account = account;
    },
    initialize() {
      actions.push("initialize");
      const { tls } = qualificationIdentities(base);
      for (const dir of [dirname(paths.key), dirname(paths.database), paths.temporary]) {
        mkdirSync(dir, { mode: 0o700, recursive: true });
      }
      writeFileSync(paths.key, tls.key, { flag: "wx", mode: 0o600 });
      writeFileSync(paths.certificate, tls.cert, { flag: "wx", mode: 0o600 });
      offlineState(paths, policy, reservation.installationId, "initialize");
    },
    migrate() {
      actions.push("migrate");
      offlineState(paths, policy, reservation.installationId, "migrate");
    },
    register() { actions.push("register"); this.supervisor = "stopped"; },
    unregister() { actions.push("unregister"); this.supervisor = "absent"; },
    async ready(selected) {
      return await probeReadiness(paths, policy, selected, 2000) === process.pid;
    },
    async start() {
      actions.push("start");
      service = await startLifecycle(paths, JSON.parse(readFileSync(paths.configuration)), policy);
      this.supervisor = "running";
    },
    async stop() {
      actions.push("stop");
      await service.close();
      service = undefined;
      this.supervisor = "stopped";
    },
  };

  const releases = new Map();
  const destination = {
    anchor,
    change(path, mode, bytes) {
      if (!bytes) return unlinkSync(path);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const temp = path + "." + randomUUID();
      writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
      chmodSync(temp, mode);
      renameSync(temp, path);
    },
  };
  const bootstrap = platformBootstrap(target, arch, {
    releaseFor: (generation, hash) => releases.get(generation + "/" + hash),
    fixture: destination, inspectAcl: policy.inspectAcl,
  });
  function addRelease({ generation, manifestSha256 }, native) {
    const files = { launcher: native?.launcher ?? Buffer.from("launcher-" + generation),
      identity: native?.identity ?? Buffer.from("identity-" + generation),
      definition: readFileSync(target === "macos" ? "integrations/launchd/io.github.psmfd.copilot-expertise.plist" :
        "integrations/systemd/copilot-expertise.service") };
    const pins = native?.pins ?? Object.fromEntries(Object.entries(files).map(([key, data]) => [key, digest(data)]));
    releases.set(generation + "/" + manifestSha256, { files, pins });
    return files;
  }

  function context(generation) {
    const source = join(base, generation);
    const files = runtimePaths.map(path => {
      const bytes = Buffer.from(generation + "/" + path);
      const file = join(source, path);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, bytes, { flag: "wx" });
      chmodSync(file, path === "bin/node" ? 0o555 : 0o444);
      return { path, size: bytes.length, sha256: digest(bytes) };
    });
    const manifest = Buffer.from(JSON.stringify({ version: 1, target, arch, generation, files }));
    writeFileSync(join(source, "manifest.json"), manifest, { mode: 0o600 });
    for (const [algorithm, signature] of Object.entries(signManifest(manifest))) {
      writeFileSync(join(source, "manifest." + algorithm + ".sig"), signature, { mode: 0o600 });
    }
    const store = localAdminFiles({ anchor, inspectAcl: policy.inspectAcl, publicKey, source,
      sourcePolicy: { ...policy, anchor: source } });
    const release = { generation, manifestSha256: digest(manifest) };
    const filesForBootstrap = addRelease(release);
    return { target, arch, reservation, release, bootstrap, filesForBootstrap,
      store, platform, source, publicKey };
  }
  return { anchor, layout, paths, platform, account, actions, destination, signing, addRelease, first: context("one"), second: context("two") };
}
