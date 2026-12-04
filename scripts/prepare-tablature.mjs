// Explicit preparation only. The application never invokes this downloader/installer.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const target = path.join(root, ".local/runtime/tablature");
const prototype = path.join(root, ".local/solo-prototype");
const sha = async (file) => {
  const h = createHash("sha256");
  for await (const c of createReadStream(file)) h.update(c);
  return h.digest("hex");
};
const base = path.join(root, ".local/runtime/separator/py");
const relativePython =
  process.platform === "win32" ? "py/python.exe" : "py/bin/python3";
const python = path.join(target, relativePython);
await fs.access(
  path.join(base, process.platform === "win32" ? "python.exe" : "bin/python3"),
);
try {
  await fs.access(path.join(prototype, "manifest.json"));
} catch {
  if (process.platform !== "win32")
    throw new Error(
      "Prepara primero el entorno y modelos del prototipo según docs/solo-prototype.md",
    );
  await run(
    path.join(
      process.env.ProgramFiles ?? "C:/Program Files",
      "PowerShell/7/pwsh.exe",
    ),
    [
      "-NoProfile",
      "-File",
      path.join(root, "scripts/solo-prototype/bootstrap.ps1"),
    ],
    { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
}
await fs.mkdir(target, { recursive: true });
try {
  await fs.access(python);
} catch {
  console.log("Copiando Python y los motores CPU locales...");
  await fs.cp(base, path.join(target, "py"), {
    recursive: true,
    dereference: true,
  });
}
console.log("Preparando dependencias fijadas del motor de tablaturas...");
await run(
  "uv",
  [
    "pip",
    "install",
    "--python",
    python,
    "--system",
    "--break-system-packages",
    "--link-mode",
    "copy",
    "--no-deps",
    "-r",
    path.join(root, "scripts/solo-prototype/requirements.txt"),
  ],
  { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
);
const prior = JSON.parse(
  await fs.readFile(path.join(prototype, "manifest.json"), "utf8"),
);
const assets = [];
await fs.mkdir(path.join(target, "models"), { recursive: true });
for (const name of [
  "solo.safetensors",
  "guitar.safetensors",
  "mert-config.json",
  "basic-pitch.onnx",
]) {
  const source = path.join(prototype, "models", name),
    relative = `models/${name}`;
  const expected = prior.assets.find((a) => a.path === relative)?.sha256;
  if (!expected || (await sha(source)) !== expected)
    throw new Error(`Modelo local modificado: ${name}`);
  const destination = path.join(target, relative);
  let valid = false;
  try {
    valid = (await sha(destination)) === expected;
  } catch {}
  if (!valid) await fs.copyFile(source, destination);
  assets.push({ path: relative, sha256: expected });
}
await fs.mkdir(path.join(target, "engine"), { recursive: true });
for (const [source, relative] of [
  ["scripts/tablature/worker.py", "worker.py"],
  ["scripts/solo-prototype/prototype.py", "engine/prototype.py"],
  ["scripts/solo-prototype/core.py", "engine/core.py"],
]) {
  await fs.copyFile(path.join(root, source), path.join(target, relative));
  assets.push({
    path: relative,
    sha256: await sha(path.join(target, relative)),
  });
}
await fs.writeFile(
  path.join(target, "manifest.json"),
  JSON.stringify(
    {
      schema_version: 1,
      engine: "tablature-cpu-v1",
      python: relativePython,
      worker: "worker.py",
      assets,
      notice:
        "Optional local evaluation runtime. Model weights are not included in public archives.",
    },
    null,
    2,
  ),
);
console.log(`Motor local listo: ${target}`);
