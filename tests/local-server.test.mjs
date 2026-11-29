import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

test(
  "local server serves files and handles directories and malformed paths",
  { timeout: 10000 },
  async (t) => {
    const root = new URL("../", import.meta.url);
    const dir = mkdtempSync(join(tmpdir(), "atlas-local-"));
    let child, closed;
    t.after(async () => {
      child?.kill();
      await closed;
      rmSync(dir, { recursive: true, force: true });
    });

    for (const path of ["scripts", "worker", "lib", "drizzle", "package.json"])
      cpSync(new URL(path, root), join(dir, path), { recursive: true });
    symlinkSync(
      fileURLToPath(new URL("node_modules", root)),
      join(dir, "node_modules"),
    );
    mkdirSync(join(dir, "dist/client/assets"), { recursive: true });
    writeFileSync(join(dir, "dist/client/index.html"), "<main>Atlas</main>");
    writeFileSync(join(dir, "dist/client/assets/main.js"), "export {}");
    writeFileSync(join(dir, "gh"), "#!/bin/sh\nprintf 'test-token\\n'\n", {
      mode: 0o755,
    });

    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    child = spawn(process.execPath, ["scripts/local.mjs"], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: dir + delimiter + process.env.PATH,
        XDG_STATE_HOME: join(dir, "state"),
        PORT: String(port),
      },
    });
    closed = new Promise((resolve) => child.once("close", resolve));
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    assert.match(
      await Promise.race([
        once(child.stdout, "data").then(([output]) => String(output)),
        closed.then(() => {
          throw new Error("Local server exited: " + stderr);
        }),
      ]),
      new RegExp("^" + origin + "/"),
    );

    for (const [path, status, body] of [
      ["/", 200, "<main>Atlas</main>"],
      ["/assets/main.js", 200, "export {}"],
      ["/assets", 404, ""],
      ["/assets/", 404, ""],
      ["/assets/missing.js", 404, ""],
      ["/assets/main.js/child", 404, ""],
      ["/assets/%00", 404, ""],
      ["/assets/%ZZ", 400, ""],
      ["/api/%ZZ", 400, ""],
    ]) {
      const response = await fetch(origin + path);
      assert.equal(response.status, status, path);
      assert.equal(await response.text(), body, path);
    }
  },
);
