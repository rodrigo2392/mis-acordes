import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { portableLayout } from "./portable-layout.mjs";
export async function packagePortable({
  root = path.resolve(import.meta.dirname, ".."),
  platform = process.platform,
  arch = process.arch,
  withModel = true,
  variant = "",
} = {}) {
  const layout = portableLayout(root, platform, arch, variant);
  const { output, executable, resources, archive } = layout;
  await fs.mkdir(path.dirname(executable), { recursive: true });
  await fs.mkdir(resources, { recursive: true });
  await fs.copyFile(
    path.join(
      root,
      "target/release",
      platform === "win32" ? "mis-acordes.exe" : "mis-acordes",
    ),
    executable,
  );
  if (platform !== "win32") await fs.chmod(executable, 0o755);
  await fs.cp(
    path.join(root, ".local/runtime"),
    path.join(resources, "runtime"),
    { recursive: true },
  );
  if (withModel) {
    await fs.mkdir(path.join(resources, "models"), { recursive: true });
    await fs.copyFile(
      path.join(root, ".local/models/ggml-small.bin"),
      path.join(resources, "models/ggml-small.bin"),
    );
  }
  for (const file of ["README.md", "THIRD_PARTY.md", "LICENSE"])
    await fs.copyFile(path.join(root, file), path.join(output, file));
  if (platform === "darwin") {
    const { version } = JSON.parse(
      await fs.readFile(path.join(root, "package.json"), "utf8"),
    );
    await fs.copyFile(
      path.join(root, "src-tauri/icons/icon.icns"),
      path.join(resources, "icon.icns"),
    );
    const plist = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>mis-acordes</string><key>CFBundleIdentifier</key><string>dev.rm.mis-acordes</string><key>CFBundleName</key><string>Mis Acordes</string><key>CFBundleDisplayName</key><string>Mis Acordes</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleVersion</key><string>${version}</string><key>CFBundleIconFile</key><string>icon.icns</string><key>LSMinimumSystemVersion</key><string>12.0</string><key>NSHighResolutionCapable</key><true/></dict></plist>`;
    await fs.writeFile(
      path.join(path.dirname(resources), "Info.plist"),
      plist.replace(
        "</dict>",
        "<key>NSMicrophoneUsageDescription</key><string>Mis Acordes usa el micrófono para afinar tu guitarra. El audio se analiza en tu equipo y no se graba ni se envía.</string></dict>",
      ),
    );
  }
  if (archive)
    execFileSync(
      "tar",
      ["-czf", archive, "-C", path.dirname(output), path.basename(output)],
      { windowsHide: true, stdio: "pipe" },
    );
  return layout;
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.includes("--variant"))
    throw new Error(
      "Las variantes de release están deshabilitadas; usa node scripts/package-portable.mjs.",
    );
  const result = await packagePortable({
    withModel: !process.argv.includes("--without-model"),
  });
  console.log(
    `Portable development build: ${result.output}${result.archive ? `\nArchive: ${result.archive}` : ""}`,
  );
}
