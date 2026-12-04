import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { packagePortable } from "./package-portable.mjs";
test("named variants fail before writing another release directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mis-acordes-package-"));
  try {
    await assert.rejects(
      packagePortable({
        root,
        platform: "win32",
        arch: "x64",
        variant: "next",
        withModel: false,
      }),
      /variantes de release/i,
    );
    await assert.rejects(fs.access(path.join(root, "release")));
  } finally {
    const resolved = path.resolve(root);
    assert(
      resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) &&
        path.basename(resolved).startsWith("mis-acordes-package-"),
    );
    await fs.rm(resolved, { recursive: true, force: true });
  }
});
test("staged Unix archives retain their bundle layout after extraction", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mis-acordes-package-"));
  try {
    for (const dir of [
      "target/release",
      ".local/runtime/whisper/bin",
      "src-tauri/icons",
    ])
      await fs.mkdir(path.join(root, dir), { recursive: true });
    for (const file of [
      "target/release/mis-acordes",
      ".local/runtime/ffmpeg",
      ".local/runtime/whisper/bin/whisper-cli",
      "src-tauri/icons/icon.icns",
      "README.md",
      "THIRD_PARTY.md",
      "LICENSE",
    ])
      await fs.writeFile(path.join(root, file), "fixture");
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ version: "9.8.7" }),
    );
    await fs.chmod(path.join(root, ".local/runtime/ffmpeg"), 0o755);
    await fs.chmod(
      path.join(root, ".local/runtime/whisper/bin/whisper-cli"),
      0o755,
    );
    for (const platform of ["linux", "darwin"]) {
      const layout = await packagePortable({
        root,
        platform,
        arch: "test",
        withModel: false,
      });
      const extract = path.join(root, `extracted-${platform}`);
      await fs.mkdir(extract);
      execFileSync("tar", ["-xzf", layout.archive, "-C", extract], {
        windowsHide: true,
        stdio: "pipe",
      });
      const final = path.join(extract, path.basename(layout.output));
      const executable = path.join(
        final,
        path.relative(layout.output, layout.executable),
      );
      const resources = path.join(
        final,
        path.relative(layout.output, layout.resources),
      );
      assert.equal(await fs.readFile(executable, "utf8"), "fixture");
      assert.equal(
        await fs.readFile(path.join(resources, "runtime/ffmpeg"), "utf8"),
        "fixture",
      );
      if (platform === "darwin") {
        assert(
          (
            await fs.readFile(
              path.join(final, "Mis Acordes.app/Contents/Info.plist"),
              "utf8",
            )
          ).includes("<string>mis-acordes</string>"),
        );
        const plist = await fs.readFile(
          path.join(final, "Mis Acordes.app/Contents/Info.plist"),
          "utf8",
        );
        assert.match(
          plist,
          /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+<\/string>/,
        );
        assert.match(
          plist,
          /<key>CFBundleShortVersionString<\/key><string>9\.8\.7<\/string>/,
        );
        assert.match(
          plist,
          /<key>CFBundleVersion<\/key><string>9\.8\.7<\/string>/,
        );
      }
      if (process.platform !== "win32") {
        assert((await fs.stat(executable)).mode & 0o111);
        assert(
          (await fs.stat(path.join(resources, "runtime/ffmpeg"))).mode & 0o111,
        );
      }
    }
  } finally {
    const resolved = path.resolve(root);
    assert(
      resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) &&
        path.basename(resolved).startsWith("mis-acordes-package-"),
    );
    await fs.rm(resolved, { recursive: true, force: true });
  }
});
