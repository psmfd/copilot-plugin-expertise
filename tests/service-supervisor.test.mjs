import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildServiceNative } from "../scripts/build-service-native.mjs";
import { launcherHeader } from "../scripts/service-launcher.mjs";
import { supervisorPlan } from "../scripts/service-supervisor.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { fixture } from "./service-admin-fixture.mjs";

test("supervisor plans use fixed system domains and an explicit stop before unregister", () => {
  for (const target of ["macos", "debian13"]) {
    const plan = operation => supervisorPlan(target, "arm64", operation);
    for (const operation of ["register", "unregister", "start", "stop"]) {
      for (const [path, domain, ...rest] of plan(operation)) {
        assert.equal(path, target === "macos" ? "/bin/launchctl" : "/usr/bin/systemctl");
        if (target === "debian13") assert.equal(domain, "--system");
        assert.doesNotMatch(rest.join(" "), /gui|user|sudo|\.\./);
      }
    }
    assert.throws(() => plan("constructor"));
    assert.throws(() => plan("start --user"));
  }
  assert.throws(() => supervisorPlan("macos", "x64", "start"));
});

test("systemd pins the dedicated identity, writable tree and loopback policy", () => {
  const layout = platformLayout("debian13", "arm64");
  const lines = readFileSync("integrations/systemd/copilot-expertise.service", "utf8").trim().split("\n");
  for (const setting of ["User=" + layout.account, "Group=" + layout.account, "ExecStart=" + layout.runtime + "/launcher",
    "UMask=0077", "NoNewPrivileges=yes", "ReadWritePaths=" + layout.state, "ProtectSystem=strict",
    "IPAddressDeny=any", "IPAddressAllow=127.0.0.1/32", "Restart=always", "WantedBy=multi-user.target"]) {
    assert.deepEqual(lines.filter(line => line.startsWith(setting.split("=")[0] + "=")), [setting]);
  }
  assert.ok(!lines.some(line => /^(Environment|ExecStartPre|ExecStartPost|ExecStop|PIDFile)/.test(line)));
});

test("launchd starts only the identity helper in the system daemon", { skip: process.platform !== "darwin" }, () => {
  const path = "integrations/launchd/io.github.psmfd.copilot-expertise.plist";
  const plist = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path]));
  const layout = platformLayout("macos", "arm64");
  assert.deepEqual(plist.ProgramArguments, [layout.runtime + "/identity"]);
  assert.equal(plist.UserName, undefined);
  assert.equal(plist.GroupName, undefined);
  assert.equal(plist.InitGroups, undefined);
  assert.equal(plist.Umask, 0o077);
  assert.equal(plist.Disabled, true);
  assert.equal(plist.Program, undefined);
  assert.equal(plist.KeepAlive, true);
  assert.equal(plist.EnvironmentVariables, undefined);
});

test("compile a signed-fixture launcher and refuse a desktop identity and ACL substitution", t => {
  const target = process.platform === "darwin" ? "macos" : "debian13";
  const layout = platformLayout(target, process.arch);
  const { first } = fixture(t, 34219, target, process.arch);
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "launcher-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = { layout, root: first.source, expected: { ...first.release, publicKey: first.publicKey },
    policy: { anchor: first.source, installerUid: process.getuid(), inspectAcl: () => true } };
  const header = launcherHeader(input);
  assert.ok(header.includes(layout.generations + "/one/bin/node"));
  assert.ok(!header.includes(directory) && !header.includes(first.source));
  const source = join(directory, "release.h");
  writeFileSync(source, header);
  const exe = join(directory, "launcher");
  buildServiceNative(directory);
  if (process.env.EXPERTISE_ANALYZE_MACOS === "1") {
    assert.equal(process.platform, "darwin");
    for (const program of ["launcher", "install-bootstrap", "identity", "platform", "release-trust", "stage-generation"]) {
      const analysis = spawnSync("/usr/bin/clang", ["--analyze", "-Xanalyzer", "-analyzer-output=text",
        "-std=gnu11", '-DOPERATOR_GENERATION="one"', "-I", directory, "integrations/native/" + program + ".c"],
      { encoding: "utf8" });
      assert.equal(analysis.status, 0, analysis.stderr);
      assert.doesNotMatch(analysis.stderr, /warning:|error:/);
    }
  }
  const stage = join(directory, "stage-generation");
  assert.equal(spawnSync(stage, ["--alternate-root"], { encoding: "utf8" }).status, 1);
  const result = spawnSync(exe, [], { encoding: "utf8", env: { NODE_OPTIONS: "--require=/private/canary" } });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), "Protected service operation refused.");
  assert.equal(result.stdout, "");
  const fd = openSync(source, "r");
  try {
    const probe = () => spawnSync(exe, ["--acl"], { stdio: ["ignore", "ignore", "ignore", fd] }).status;
    assert.equal(probe(), 0);
    if (process.platform === "darwin") {
      execFileSync("/bin/chmod", ["+a", "user:" + userInfo().username + " allow read", source]);
      assert.equal(probe(), 1);
    }
  } finally {
    closeSync(fd);
  }
  writeFileSync(join(first.source, "manifest.ed25519.sig"), Buffer.alloc(64));
  assert.throws(() => launcherHeader(input));
});

test("account plans reserve distinct numeric identities without interactive shells", async () => {
  const { accountPlan } = await import("../scripts/service-account.mjs");
  const reservation = { installationId: "00000000-0000-4000-8000-000000000001", serviceUid: 811, serviceGid: 812 };
  for (const target of ["macos", "debian13"]) {
    const plan = accountPlan(target, "arm64", reservation);
    const args = plan.flat();
    assert.ok(args.includes("811") && args.includes("812"));
    assert.ok(args.includes(target === "macos" ? "/usr/bin/false" : "/usr/sbin/nologin"));
    assert.ok(plan.every(([exe]) => exe.startsWith("/usr/")));
    for (const serviceUid of [0, -1, "811", 1.2, undefined]) {
      assert.throws(() => accountPlan(target, "arm64", { ...reservation, serviceUid }));
    }
  }
});

test("the guest probe refuses unknown roles without diagnostic disclosure", () => {
  const result = spawnSync(process.execPath, ["tests/service-platform-probe.mjs", "/private/canary"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), "PLATFORM_PROBE_FAILED");
});
