import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

test("shell bootstrap preserves fork metadata with empty and populated pack options", {
  skip: process.platform === "win32"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "ctb-bootstrap-"));
  try {
    const source = join(root, "fixture");
    const bin = join(root, "bin");
    const archive = join(root, "fixture.tar.gz");
    const result = join(root, "result.json");
    const url = join(root, "url.txt");
    await mkdir(join(source, "dist"), { recursive: true });
    await mkdir(bin);
    await writeFile(join(source, "package.json"), '{"type":"module"}');
    await writeFile(join(source, "pack-manifest.json"), JSON.stringify({
      defaultPack: "telegram", supportedPacks: { telegram: {} }
    }));
    await writeFile(join(source, "dist", "cli.js"), `
      import fs from "node:fs";
      fs.writeFileSync(process.env.FIXTURE_RESULT, JSON.stringify({
        args: process.argv.slice(2),
        owner: process.env.CTB_INSTALL_SOURCE_REPO_OWNER,
        repo: process.env.CTB_INSTALL_SOURCE_REPO_NAME,
        ref: process.env.CTB_INSTALL_SOURCE_REF,
        kind: process.env.CTB_INSTALL_SOURCE_KIND
      }));
    `);
    await run("tar", ["-czf", archive, "-C", root, "fixture"]);
    await writeFile(join(bin, "curl"), '#!/bin/sh\necho "$*" > "$FIXTURE_URL"\ncat "$FIXTURE_ARCHIVE"\n');
    await writeFile(join(bin, "npm"), "#!/bin/sh\nexit 0\n");
    await chmod(join(bin, "curl"), 0o700);
    await chmod(join(bin, "npm"), 0o700);
    await symlink(process.execPath, join(bin, "node"));
    const script = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "install-from-github.sh");
    for (const override of [false, true]) {
      const owner = override ? "fixture-owner" : "pamekar";
      const repo = override ? "fixture-repo" : "telegram-codex-bridge";
      const ref = override ? "review" : "master";
      const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`,
        FIXTURE_RESULT: result, FIXTURE_URL: url, FIXTURE_ARCHIVE: archive };
      delete env.CTB_REPO_OWNER;
      delete env.CTB_REPO_NAME;
      if (override) Object.assign(env, { CTB_REPO_OWNER: owner, CTB_REPO_NAME: repo });
      const options = override ? ["--pack-option", "fixture=value"] : [];
      await run("/bin/bash", [script, "--ref", ref, "--pack", "telegram", ...options], { env });
      assert.deepEqual(JSON.parse(await readFile(result, "utf8")), {
        args: ["install", "--pack", "telegram", ...options], owner, repo, ref, kind: "github-archive"
      });
      assert.ok((await readFile(url, "utf8")).includes(`/${owner}/${repo}/tar.gz/refs/heads/${ref}`));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
