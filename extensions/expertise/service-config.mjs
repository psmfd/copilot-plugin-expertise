import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createPinnedAdapterClient } from "../../service/adapter-client.mjs";

// This development-only descriptor is not a production trust or discovery mechanism.
export async function syntheticServiceClient(path, environment = process.env) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) {
    throw new Error("Synthetic service configuration unavailable.");
  }
  try {
    const actual = await realpath(path);
    const cwd = await realpath(process.cwd());
    const fromWorkspace = relative(cwd, actual);
    if (actual !== path || fromWorkspace === "" ||
        (fromWorkspace !== ".." && !fromWorkspace.startsWith(`..${sep}`) && !isAbsolute(fromWorkspace))) {
      throw new Error();
    }
    for (let current = dirname(path); ; current = dirname(current)) {
      const info = await lstat(current);
      const stickyRoot = info.uid === 0 && (info.mode & 0o1000);
      if (!info.isDirectory() || ![0, process.getuid()].includes(info.uid) ||
          ((info.mode & 0o022) && !stickyRoot)) throw new Error();
      if (dirname(current) === current) break;
    }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let data;
    try {
      const info = await file.stat();
      if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 ||
          (info.mode & 0o077) || info.size > 24_000) throw new Error();
      const buffer = Buffer.alloc(24_001);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > 24_000) throw new Error();
      data = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
    const config = JSON.parse(data);
    if (!config || Array.isArray(config) ||
        Object.keys(config).sort().join(",") !== "certificate,credential,port,synthetic" ||
        config.synthetic !== true) throw new Error();
    const proxyUrl = environment.HTTPS_PROXY || environment.https_proxy ||
      environment.HTTP_PROXY || environment.http_proxy;
    if (!proxyUrl) throw new Error();
    return createPinnedAdapterClient({
      port: config.port, certificate: config.certificate, credential: config.credential, proxyUrl,
    });
  } catch {
    throw new Error("Synthetic service configuration unavailable.");
  }
}
