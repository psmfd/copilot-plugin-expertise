const { constants } = require("node:fs");
const { access, lstat } = require("node:fs/promises");
const { dirname, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const vscode = require("vscode");

async function verifyOperatorFile(file) {
  if (process.getuid?.() === undefined || process.getuid() === 0) {
    throw new Error("Search requires an unprivileged reader account.");
  }
  for (let path = file; ; path = dirname(path)) {
    const info = await lstat(path);
    const leaf = path === file;
    const stickyAncestor = !leaf && info.isDirectory() && (info.mode & 0o1000);
    if (info.uid !== 0 || (leaf
      ? !info.isFile() || info.nlink !== 1 || (info.mode & 0o777) !== 0o440
      : !info.isDirectory() || (!stickyAncestor && (info.mode & 0o022)))) {
      throw new Error("Path is outside the operator ownership boundary.");
    }
    if (!stickyAncestor) {
      try {
        await access(path, constants.W_OK);
        throw new Error("Reader has write access to an operator path.");
      } catch (error) {
        if (!["EACCES", "EPERM", "EROFS"].includes(error.code)) throw error;
      }
    }
    if (dirname(path) === path) return;
  }
}

function activate(context) {
  const manifest = join(context.extensionPath, "package.json");
  const registry = dirname(context.extensionPath);
  const installation = dirname(registry);
  const reader = join(installation, "plugin", "extensions", "expertise", "snapshot-reader.mjs");
  context.subscriptions.push(vscode.lm.registerTool("local-expertise_expertise_search", {
    async invoke({ input }, token) {
      let searchSnapshot;
      try {
        if (__filename !== join(context.extensionPath, "extension.cjs")) {
          throw new Error("Unexpected extension entry point.");
        }
        await Promise.all([__filename, manifest, join(registry, "extensions.json"), reader].map(verifyOperatorFile));
        ({ searchSnapshot } = await import(pathToFileURL(reader).href));
      } catch {
        throw new Error("The operator-owned VS Code expertise runtime failed verification.");
      }
      if (token.isCancellationRequested) throw new vscode.CancellationError();
      const result = await searchSnapshot(input);
      if (token.isCancellationRequested) throw new vscode.CancellationError();
      if (typeof result !== "string") throw new Error(result.textResultForLlm);
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(result)]);
    },
  }));
}

module.exports = { activate };
