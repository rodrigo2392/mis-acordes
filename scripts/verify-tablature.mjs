import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
const run = promisify(execFile),
  root = path.resolve(import.meta.dirname, "..");
const verifyBundled = process.env.MIS_ACORDES_VERIFY_BUNDLED === "1";
const id = Date.now(),
  data = path.join(root, `.local/tablature-native-${id}`),
  out = path.join(root, `test-results/tablature-${id}`);
await fs.mkdir(data, { recursive: true });
await fs.mkdir(out, { recursive: true });
const input = path.join(data, "Solo real de guitarra.wav");
await run(
  "ffmpeg",
  [
    "-nostdin",
    "-y",
    "-v",
    "error",
    "-ss",
    "120",
    "-t",
    "38",
    "-i",
    path.join(root, ".local/solo-prototype/data/rock/4FLjT5V5Hog.m4a"),
    "-ac",
    "2",
    "-ar",
    "44100",
    input,
  ],
  { windowsHide: true },
);
const executable =
  process.env.MIS_ACORDES_TEST_EXECUTABLE ??
  path.join(root, "target/debug/mis-acordes.exe");
const log = await fs.open(path.join(out, "app.log"), "w");
const child = spawn(executable, [], {
  cwd: verifyBundled ? data : root,
  windowsHide: true,
  env: {
    ...process.env,
    MIS_ACORDES_DATA_DIR: data,
    MIS_ACORDES_RUNTIME_DIR: verifyBundled
      ? undefined
      : path.join(root, ".local/runtime"),
    WEBVIEW2_USER_DATA_FOLDER: path.join(data, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=9452 --remote-allow-origins=http://localhost:9452",
  },
  stdio: ["ignore", log.fd, log.fd],
});
const checks = [],
  errors = [],
  external = [];
let browser, page;
const pass = (name, detail) => {
  checks.push({ name, detail });
  console.log(`PASS ${name}`);
};
async function until(fn, name, timeout = 20000) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await delay(150);
  } while (Date.now() < end);
  throw new Error(`Tiempo agotado: ${name}`);
}
try {
  await until(async () => {
    try {
      return (await fetch("http://127.0.0.1:9452/json/version")).ok;
    } catch {
      return false;
    }
  }, "Abrir app");
  browser = await chromium.connectOverCDP("http://127.0.0.1:9452");
  page =
    browser.contexts()[0].pages()[0] ??
    (await browser.contexts()[0].waitForEvent("page"));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      !/^https?:\/\/(?:127\.0\.0\.1|localhost|tauri\.localhost|asset\.localhost|ipc\.localhost)(?::\d+)?\//.test(
        r.url(),
      )
    )
      external.push(r.url());
  });
  await page
    .getByRole("heading", { name: "Abre una canción", exact: true })
    .waitFor();
  const expectedScript = (
    await fs.readFile(path.join(root, "dist/index.html"), "utf8")
  )
    .match(/src="([^"]+\.js)"/)[1]
    .split("/")
    .pop();
  const actualScript = (
    await page.locator('script[type="module"]').getAttribute("src")
  )
    .split("/")
    .pop();
  assert.equal(
    actualScript,
    expectedScript,
    "El binario nativo debe incluir el frontend recién compilado",
  );
  pass("El binario nativo incorpora el frontend actual", actualScript);
  const invoke = (command, args = {}) =>
    page.evaluate(
      ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  const boot = () => invoke("get_bootstrap");
  if (verifyBundled) {
    const diagnostics = (await boot()).diagnostics;
    assert(
      diagnostics.tablature.available,
      "El motor de tablaturas empaquetado debe estar listo",
    );
    assert(
      path
        .resolve(diagnostics.tablature.path)
        .toLowerCase()
        .startsWith(
          path
            .resolve(path.dirname(executable), "runtime/tablature")
            .toLowerCase(),
        ),
      "El motor debe resolverse desde la release, sin usar el proyecto",
    );
    pass(
      "Motor de tablaturas resuelto desde los recursos de la release",
      diagnostics.tablature.path,
    );
  }
  const song = await invoke("import_file", { path: input });
  await invoke("start_analysis", { id: song.id, withLyrics: false });
  await until(async () => !(await boot()).current_job, "Preparar audio", 60000);
  const openSong = async () => {
    await page.reload();
    await page.getByRole("button", { name: /Solo real de guitarra/ }).click();
    await page
      .getByRole("button", { name: "Tablaturas experimentales", exact: true })
      .click();
  };
  await openSong();
  assert.equal((await boot()).diagnostics.tablature.available, true);
  await page
    .getByRole("button", { name: "Detectar solos y generar", exact: true })
    .click();
  const generated = await until(
    async () => {
      const s = (await boot()).songs.find((s) => s.id === song.id);
      return s.tablature_revision > 0 ? s : null;
    },
    "Generar tablatura real",
    240000,
  );
  assert(generated.tablature.original.notes.length > 0);
  assert(generated.tablature.original.regions.length > 0);
  await page.locator("[data-tab-note]").first().waitFor();
  pass("Generación automática real, sin servicios externos", {
    notes: generated.tablature.original.notes.length,
    regions: generated.tablature.original.regions.length,
  });
  const first = generated.tablature.original.notes[0],
    pitch = first.midi === 86 ? 85 : first.midi + 1;
  await page.locator(`[data-tab-note="${first.id}"]`).click();
  await page
    .getByRole("spinbutton", { name: "Nota MIDI", exact: true })
    .fill(String(pitch));
  await page
    .getByRole("button", { name: "Guardar tablatura", exact: true })
    .click();
  const saved = await until(async () => {
    const s = (await boot()).songs.find((s) => s.id === song.id);
    return s.tablature_revision > generated.tablature_revision ? s : null;
  }, "Guardar corrección");
  assert.equal(
    saved.tablature.edits.notes.find((n) => n.id === first.id).midi,
    pitch,
  );
  assert.equal(saved.tablature.original.notes[0].midi, first.midi);
  await openSong();
  await page.locator(`[data-tab-note="${first.id}"]`).click();
  assert.equal(
    await page
      .getByRole("spinbutton", { name: "Nota MIDI", exact: true })
      .inputValue(),
    String(pitch),
  );
  pass(
    "Correcciones persistentes tras reapertura, con análisis original intacto",
  );
  const noteCount = await page.locator("[data-tab-note]").count();
  await page.locator("audio").evaluate((el, end) => {
    el.currentTime = (end - 250) / 1000;
  }, saved.tablature.original.regions[0].end_ms);
  await page
    .getByRole("button", { name: "Añadir nota aquí", exact: true })
    .click();
  assert.equal(await page.locator("[data-tab-note]").count(), noteCount + 1);
  await page.getByRole("button", { name: "Quitar nota", exact: true }).click();
  assert.equal(await page.locator("[data-tab-note]").count(), noteCount);
  await page
    .getByRole("button", { name: "Descartar cambios", exact: true })
    .click();
  await page.locator(`[data-tab-note="${first.id}"]`).click();
  pass("Insertar y quitar notas no altera el análisis original");
  const before = await page.locator("audio").evaluate((el) => el.currentTime);
  await page
    .getByRole("checkbox", { name: "Escuchar guitarra", exact: true })
    .check();
  await until(
    () =>
      page
        .locator("audio")
        .evaluate(
          (el) => el.currentSrc.includes("guitar.wav") && el.readyState >= 1,
        ),
    "Pista de guitarra",
  );
  assert(
    Math.abs(
      (await page.locator("audio").evaluate((el) => el.currentTime)) - before,
    ) < 0.15,
  );
  await page
    .getByRole("checkbox", { name: "Escuchar guitarra", exact: true })
    .uncheck();
  await until(
    () =>
      page
        .locator("audio")
        .evaluate(
          (el) => el.currentSrc.includes("playback.wav") && el.readyState >= 1,
        ),
    "Volver a mezcla",
  );
  pass("La guitarra separada utiliza el mismo reproductor y conserva el reloj");
  await page.evaluate(() => {
    const original = window.fetch;
    window.__tabOriginalFetch = original;
    window.fetch = async function (input, options) {
      if (String(input).includes("/get_tablature_audio")) {
        window.__tabAudioPending = true;
        await new Promise((r) => setTimeout(r, 1200));
        const value = await original.call(this, input, options);
        window.__tabAudioPending = false;
        return value;
      }
      return original.call(this, input, options);
    };
  });
  await page
    .getByRole("checkbox", { name: "Escuchar guitarra", exact: true })
    .check();
  await until(
    () => page.evaluate(() => window.__tabAudioPending === true),
    "Petición de guitarra pendiente",
  );
  await page
    .getByRole("button", { name: "Acompañamiento", exact: true })
    .click();
  await until(
    () => page.evaluate(() => window.__tabAudioPending === false),
    "Respuesta tardía de guitarra",
  );
  assert(
    await page
      .locator("audio")
      .evaluate((el) => el.currentSrc.includes("playback.wav")),
  );
  await page.evaluate(() => (window.fetch = window.__tabOriginalFetch));
  await page
    .getByRole("button", { name: "Tablaturas experimentales", exact: true })
    .click();
  pass(
    "Una respuesta tardía de guitarra no cambia el audio al salir de Tablaturas",
  );
  for (const format of ["txt", "mid", "json"]) {
    const destination = path.join(out, `tablature.${format}`);
    await invoke("export_tablature", { id: song.id, format, destination });
    assert((await fs.stat(destination)).size > 20);
  }
  const exported = JSON.parse(
    await fs.readFile(path.join(out, "tablature.json"), "utf8"),
  );
  assert.equal(exported.edits.notes.find((n) => n.id === first.id).midi, pitch);
  pass("Exportaciones TXT/MIDI/JSON desde las correcciones guardadas");
  await page
    .getByRole("spinbutton", { name: "Final de nota", exact: true })
    .fill("0");
  assert(
    await page
      .getByRole("button", { name: "Guardar tablatura", exact: true })
      .isDisabled(),
  );
  await page
    .getByRole("button", { name: "Tu biblioteca", exact: true })
    .click();
  await page.getByRole("alertdialog").waitFor();
  pass("Tiempos inválidos y navegación con borrador se protegen");
  await page
    .getByRole("button", { name: "Conservar cambios", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Descartar cambios", exact: true })
    .click();
  const practiceSong = (await boot()).songs.find((s) => s.id === song.id);
  await invoke("save_practice", {
    id: song.id,
    expectedRevision: practiceSong.revision,
    settings: {
      ...practiceSong.practice,
      loop_start_ms: 3000,
      loop_end_ms: 15000,
      loop_enabled: false,
    },
  });
  await openSong();
  await page
    .getByRole("checkbox", { name: "Escuchar guitarra", exact: true })
    .check();
  await until(
    () =>
      page
        .locator("audio")
        .evaluate(
          (el) => el.currentSrc.includes("guitar.wav") && el.readyState >= 1,
        ),
    "Guitarra antes de regenerar",
  );
  await page
    .getByRole("combobox", { name: "Velocidad de reproducción", exact: true })
    .selectOption("0.75");
  await page.locator("audio").evaluate((el) => {
    el.volume = 0;
    el.currentTime = 5;
    return el.play();
  });
  await page
    .getByRole("button", { name: "Generar tramo A–B", exact: true })
    .click();
  await until(
    async () =>
      (await boot()).songs.find((s) => s.id === song.id).tablature_revision >
      saved.tablature_revision,
    "Regenerar A–B",
    180000,
  );
  const regenerated = (await boot()).songs.find((s) => s.id === song.id);
  assert.equal(regenerated.tablature.original.regions[0].start_ms, 3000);
  assert.equal(regenerated.tablature.original.regions[0].end_ms, 15000);
  assert(regenerated.tablature_revision > saved.tablature_revision);
  assert.deepEqual(regenerated.tablature.edits, saved.tablature.edits);
  await until(
    () =>
      page
        .locator("audio")
        .evaluate(
          (el) => el.currentSrc.includes("playback.wav") && el.readyState >= 1,
        ),
    "Restaurar audio tras regenerar",
  );
  assert(
    await page
      .locator("audio")
      .evaluate((el) => el.currentTime > 5 && !el.paused),
  );
  assert.equal(
    await page.locator("audio").evaluate((el) => el.playbackRate),
    0.75,
  );
  await page.locator("audio").evaluate((el) => el.pause());
  pass("Regenerar un tramo A–B conserva las notas manuales");
  const queued = await invoke("generate_tablature", {
    id: song.id,
    expectedRevision: regenerated.tablature_revision,
    startMs: null,
    endMs: null,
  });
  // Cancel after the real Python process starts, not merely while queued.
  const workerScript = `Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object { $_.CommandLine -like '*${song.id}*.work-tablature-*' } | Select-Object -ExpandProperty ProcessId`;
  const pid = await until(
    async () => {
      const p = await run(
        "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
        ["-NoProfile", "-Command", workerScript],
        { windowsHide: true },
      );
      return p.stdout.trim().split(/\s+/).map(Number).find(Number.isInteger);
    },
    "Worker real iniciado",
    30000,
  );
  await invoke("cancel_analysis", { jobId: queued.job_id });
  await until(
    async () => !(await boot()).current_job,
    "Cancelar worker",
    20000,
  );
  assert.deepEqual(
    (await boot()).songs.find((s) => s.id === song.id).tablature,
    regenerated.tablature,
  );
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, "Terminar proceso Python");
  const leftovers = (
    await fs.readdir(path.join(data, "songs", song.id))
  ).filter((n) => n.startsWith(".work-tablature-"));
  assert.deepEqual(leftovers, []);
  pass(
    "Cancelación termina Python, limpia temporales y conserva la tablatura previa",
  );
  const settings = (await boot()).settings;
  await invoke("save_settings", {
    settings: { ...settings, tablature_path: "" },
  });
  await openSong();
  assert(
    await page
      .getByRole("button", { name: "Detectar solos y generar", exact: true })
      .isDisabled(),
  );
  assert(
    await page
      .getByRole("button", { name: "Elegir motor local", exact: true })
      .isVisible(),
  );
  assert((await page.locator("[data-tab-note]").count()) > 0);
  await invoke("save_settings", { settings });
  await openSong();
  pass("Runtime ausente impide generar, pero conserva lectura y corrección");
  await page.setViewportSize({ width: 1024, height: 768 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({
    path: path.join(out, "tablature.png"),
    fullPage: true,
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const report = {
    passed: true,
    checks,
    errors,
    external,
    data,
    output: out,
    executable,
    release_updated: verifyBundled,
    bundledResources: verifyBundled,
  };
  await fs.writeFile(
    path.join(
      root,
      verifyBundled
        ? "docs/verification/tablature-release-windows.json"
        : "docs/verification/tablature-integration-windows.json",
    ),
    JSON.stringify(report, null, 2),
  );
  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(`Evidence: ${out}`);
} catch (e) {
  if (page)
    await page
      .screenshot({ path: path.join(out, "failure.png"), fullPage: true })
      .catch(() => {});
  throw e;
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill();
  await log.close();
}
