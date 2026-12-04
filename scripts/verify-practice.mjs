import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { generatePracticeFixture } from "./generate-practice-fixture.mjs";
import { portableLayout } from "./portable-layout.mjs";

const root = path.resolve(import.meta.dirname, "..");
const runId = Date.now().toString();
const dataDir = path.join(root, ".local", `practice-verification-${runId}`);
const output = path.join(root, "test-results", `practice-${runId}`);
const verifyBundled = process.env.MIS_ACORDES_VERIFY_BUNDLED === "1";
const executable = path.resolve(
  process.env.MIS_ACORDES_TEST_EXECUTABLE ??
    portableLayout(root, process.platform, process.arch).executable,
);
const port = 9441;
const cdp = `http://127.0.0.1:${port}`;
const checks = [];
const errors = [];
const external = [];
const artifacts = {};
const execFileAsync = promisify(execFile);
const test = (name, detail) => {
  checks.push({ name, detail });
  console.log(`PASS ${name}`);
};

async function until(probe, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await probe();
    if (value) return value;
    await delay(125);
  } while (Date.now() < deadline);
  throw new Error(`Tiempo agotado: ${description}`);
}

function within(directory, file) {
  const relative = path.relative(directory, file.replace(/^\\\\\?\\/, ""));
  return (
    Boolean(relative) &&
    !path.isAbsolute(relative) &&
    relative.split(path.sep)[0] !== ".."
  );
}

async function requestWindowsClose(testApp) {
  assert.equal(testApp.exitCode, null);
  assert.equal(testApp.signalCode, null);
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace PracticeVerification -Name Native -MemberDefinition '[DllImport("user32.dll", ExactSpelling = true, SetLastError = true)] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);'
$targetApp = Get-Process -Id ([int]$env:MIS_ACORDES_VERIFY_PID)
if ($targetApp.MainWindowHandle -eq 0) { throw 'No se encontró la ventana de la aplicación de prueba.' }
if (-not [PracticeVerification.Native]::PostMessageW($targetApp.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'No se pudo enviar WM_CLOSE.' }
`;
  await execFileAsync(
    "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    {
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, MIS_ACORDES_VERIFY_PID: String(testApp.pid) },
    },
  );
}

function instrumentPlayback() {
  const probe = (window.__practiceVerification = {
    media: [],
    clicks: [],
    marks: {},
    seeks: [],
    ended: 0,
    jobs: [],
    blockFrames: false,
    blockTimeUpdates: false,
  });
  window.Audio = new Proxy(window.Audio, {
    construct(target, args) {
      const audio = Reflect.construct(target, args);
      probe.media.push(audio);
      return audio;
    },
  });
  window.AudioContext = new Proxy(window.AudioContext, {
    construct(target, args) {
      const context = Reflect.construct(target, args);
      const create = context.createOscillator.bind(context);
      context.createOscillator = () => {
        const voice = create();
        const start = voice.start.bind(voice);
        voice.start = (when) => {
          const master = document.querySelector("audio");
          probe.clicks.push({
            when,
            now: context.currentTime,
            hz: voice.frequency.value,
            mediaTime: master?.currentTime,
            rate: master?.playbackRate,
          });
          return start(when);
        };
        return voice;
      };
      return context;
    },
  });
  const frame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) =>
    frame((time) => {
      if (!probe.blockFrames) callback(time);
    });
  document.addEventListener(
    "timeupdate",
    (event) => {
      if (probe.blockTimeUpdates && event.target.matches?.("audio"))
        event.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener(
    "seeking",
    (event) => {
      if (event.target.matches?.("audio"))
        probe.seeks.push(event.target.currentTime);
    },
    true,
  );
  document.addEventListener(
    "ended",
    (event) => {
      if (event.target.matches?.("audio")) probe.ended++;
    },
    true,
  );
  const clockButtons = new Set([
    "Marcar A",
    "Marcar B",
    "Fijar primer pulso aquí",
    "Agregar sección aquí",
  ]);
  document.addEventListener(
    "click",
    (event) => {
      const name = event.target.closest?.("button")?.textContent.trim();
      if (!clockButtons.has(name)) return;
      const audio = document.querySelector("audio");
      const position = document.querySelector(".waveform-seek");
      if (audio && position) {
        probe.marks[name] = {
          ms: Math.round(audio.currentTime * 1000),
          shownMs: Number(position.value),
          paused: audio.paused,
        };
      }
    },
    true,
  );
}

let child, log, browser, page;
try {
  await fs.mkdir(output, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  const endpointInUse = await fetch(`${cdp}/json/version`, {
    signal: AbortSignal.timeout(500),
  }).then(
    (response) => response.ok,
    () => false,
  );
  assert(!endpointInUse, `El puerto CDP ${port} ya está en uso`);
  const title = "Canción de práctica";
  const fixture = await generatePracticeFixture(
    path.join(dataDir, `${title}.wav`),
  );
  log = await fs.open(path.join(output, "application.log"), "w");
  let launchError;
  child = spawn(executable, [], {
    cwd: verifyBundled ? dataDir : root,
    windowsHide: true,
    env: {
      ...process.env,
      MIS_ACORDES_DATA_DIR: dataDir,
      MIS_ACORDES_RUNTIME_DIR: verifyBundled
        ? undefined
        : path.join(root, ".local/runtime"),
      WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=http://localhost:${port}`,
    },
    stdio: ["ignore", log.fd, log.fd],
  });
  child.on("error", (error) => {
    launchError = error;
  });
  await until(
    async () => {
      if (launchError) throw launchError;
      assert.equal(
        child.exitCode,
        null,
        `La aplicación terminó (${child.exitCode})`,
      );
      return fetch(`${cdp}/json/version`, {
        signal: AbortSignal.timeout(500),
      }).then(
        (response) => response.ok,
        () => false,
      );
    },
    "inicio de WebView2",
    30000,
  );
  browser = await chromium.connectOverCDP(cdp);
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? (await context.waitForEvent("page"));
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      ["http:", "https:"].includes(url.protocol) &&
      ![
        "tauri.localhost",
        "asset.localhost",
        "ipc.localhost",
        "127.0.0.1",
      ].includes(url.hostname)
    )
      external.push(url.href);
  });
  const initialHeading = page.getByRole("heading", {
    name: "Abre una canción",
    exact: true,
  });
  await initialHeading.waitFor();
  await page.addInitScript(instrumentPlayback);
  await page.reload();
  await initialHeading.waitFor();

  const invoke = (command, args = {}) =>
    page.evaluate(
      ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  const captureJobs = () =>
    page.evaluate(async () => {
      const { invoke, transformCallback } = window.__TAURI_INTERNALS__;
      await invoke("plugin:event|listen", {
        event: "analysis-progress",
        target: { kind: "Any" },
        handler: transformCallback(({ payload }) =>
          window.__practiceVerification.jobs.push(payload),
        ),
      });
    });
  const boot = () => invoke("get_bootstrap");
  const jobs = () => page.evaluate(() => window.__practiceVerification.jobs);
  const finish = async (id, stage = "completed", timeout = 180000) => {
    const terminal = await until(
      async () =>
        (await jobs()).find(
          (job) =>
            job.job_id === id &&
            [
              "completed",
              "completed_with_warnings",
              "cancelled",
              "failed",
            ].includes(job.stage),
        ),
      `fin del trabajo ${id}`,
      timeout,
    );
    assert.equal(terminal.stage, stage, terminal.message);
    await until(
      async () => !(await boot()).current_job,
      "liberación del trabajo",
    );
    return terminal;
  };
  const startUiJob = async (click, songId) => {
    const seen = new Set((await jobs()).map((job) => job.job_id));
    await click();
    return until(
      async () =>
        (await jobs()).find(
          (job) => job.song_id === songId && !seen.has(job.job_id),
        ),
      "inicio del trabajo de la interfaz",
    );
  };
  const screen = (name) =>
    page.screenshot({ path: path.join(output, `${name}.png`) });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const combo = (name) => page.getByRole("combobox", { name, exact: true });
  const spin = (name) => page.getByRole("spinbutton", { name, exact: true });
  const text = (name) => page.getByRole("textbox", { name, exact: true });
  const slider = (name) => page.getByRole("slider", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const panel = page.locator("details.practice-tools");
  const save = button("Guardar práctica");
  const position = slider("Posición de reproducción");
  const play = button("Reproducir");
  const pause = button("Pausar");
  const seek = async (ms) => {
    await position.fill(String(ms));
    await page.waitForFunction(
      (time) => {
        const audio = document.querySelector("audio");
        return (
          audio && !audio.seeking && Math.abs(audio.currentTime - time) < 0.06
        );
      },
      ms / 1000,
      { polling: 25 },
    );
  };
  const master = () =>
    page.locator("audio").evaluate((audio) => ({
      time: audio.currentTime,
      paused: audio.paused,
      muted: audio.muted,
      rate: audio.playbackRate,
    }));
  const openPanel = async (name) => {
    if (!(await panel.evaluate((details) => details.open)))
      await panel.locator("summary").click();
    await tab(name).click();
    assert.equal(await page.getByRole("tabpanel").count(), 1);
    assert.equal(await tab(name).getAttribute("aria-selected"), "true");
  };

  const bootstrap = await boot();
  assert.equal(bootstrap.songs.length, 0);
  assert.equal(bootstrap.settings.offline, true);
  assert.equal(path.resolve(bootstrap.diagnostics.data_dir), dataDir);
  assert(
    bootstrap.diagnostics.separation.available,
    bootstrap.diagnostics.separation.detail,
  );
  if (verifyBundled) {
    const install = path.dirname(executable);
    assert(
      within(install, bootstrap.settings.separator_path),
      bootstrap.settings.separator_path,
    );
    for (const tool of bootstrap.diagnostics.tools)
      assert(within(install, tool.path), `${tool.name}: ${tool.path}`);
  }
  await captureJobs();
  const { id } = await invoke("import_file", { path: fixture });
  const getSong = () => invoke("get_song", { id });
  const firstAnalysis = await invoke("start_analysis", {
    id,
    withLyrics: false,
  });
  const analyzed = await finish(firstAnalysis.job_id, "completed", 60000);
  const raw = await getSong();
  assert.equal(raw.duration_ms, 12000);
  assert(raw.chords.length, "El análisis inicial debe producir acordes crudos");
  assert.equal(raw.analysis.separation?.practice, undefined);
  const chord = (
    label,
    start_ms,
    end_ms,
    score = 1,
    evidence_kind = "manual",
  ) => ({
    label,
    start_ms,
    end_ms,
    score,
    evidence_kind,
    root: null,
    quality: null,
    engine_version: evidence_kind === "manual" ? "manual" : "fixture",
  });
  const words = [
    "Canción",
    "niña",
    "canta",
    "con",
    "corazón",
    "y",
    "mucha",
    "emoción",
  ];
  let startChar = 0;
  const lyrics = [
    {
      start_ms: 0,
      end_ms: 12000,
      text: words.join(" "),
      words: words.map((word, index) => {
        const start_char = startChar;
        const end_char = start_char + Array.from(word).length;
        startChar = end_char + 1;
        return {
          text: word,
          start_ms: index * 1500,
          end_ms: index * 1500 + 900,
          start_char,
          end_char,
        };
      }),
    },
  ];
  let seed = await invoke("save_edits", {
    id,
    expectedRevision: raw.revision,
    edits: {
      lyrics,
      chords: [
        chord("C", 0, 3000),
        chord("Em", 3000, 6000, 0.45, "chromagram"),
        chord("F", 6000, 11000),
        chord("N", 11000, 11950, 0.1, "ambiguous"),
        chord("Fm", 11950, 12000, 0.34, "chromagram"),
      ],
    },
  });
  await page.reload();
  await captureJobs();
  const openSong = async () => {
    await page
      .getByRole("button", { name: new RegExp(title) })
      .first()
      .click();
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await play.waitFor();
    await page.waitForFunction(
      () => document.querySelector("audio")?.readyState >= 1,
    );
  };
  await openSong();
  assert.equal(await panel.evaluate((details) => details.open), false);
  assert.equal(await page.getByRole("tab").count(), 0);
  const down = button("Bajar todos los acordes un semitono");
  const up = button("Subir todos los acordes un semitono");
  const resetTone = button("Restablecer transposición");
  const shift = page.getByRole("status", {
    name: "Transposición actual",
    exact: true,
  });
  assert.equal(
    await up.isVisible(),
    true,
    "Transponer debe estar visible sin abrir Herramientas",
  );
  assert.equal(await resetTone.isDisabled(), true);
  const sheetLabels = () =>
    page
      .locator(".chord-sheet button[data-chord]")
      .evaluateAll((elements) =>
        elements.map((element) => element.dataset.chord),
      );
  const source = await page.locator("audio").getAttribute("src");
  await up.focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await up.evaluate((element) => element === document.activeElement),
    true,
  );
  assert.deepEqual(await sheetLabels(), ["C#", "Fm", "F#", "F#m"]);
  assert.equal(await shift.textContent(), "+1 semitono");
  await button("Secuencia").click();
  assert.deepEqual(
    await page
      .locator(".sequence-row[data-chord]")
      .evaluateAll((elements) =>
        elements.map((element) => element.dataset.chord),
      ),
    ["C#", "Fm", "F#", "F#m"],
  );
  await seek(0);
  assert.equal(
    await page.locator(".current-chord").getAttribute("data-chord"),
    "C#",
  );
  await page.locator('.chord-sheet button[data-chord="C#"]').hover();
  await page
    .getByRole("tooltip", { name: "Cómo tocar C#", exact: true })
    .waitFor();
  await page.mouse.move(1, 1);
  await button("Secuencia").click();
  await down.click();
  await down.click();
  assert.deepEqual(await sheetLabels(), ["B", "D#m", "E", "Em"]);
  assert.equal(await shift.textContent(), "-1 semitono");
  await resetTone.click();
  assert.deepEqual(await sheetLabels(), ["C", "Em", "F", "Fm"]);
  for (let index = 0; index < 12; index++) await up.click();
  assert.equal(await up.isDisabled(), true);
  assert.equal(await shift.textContent(), "+12 semitonos");
  assert.deepEqual(await sheetLabels(), ["C", "Em", "F", "Fm"]);
  await resetTone.click();
  for (let index = 0; index < 12; index++) await down.click();
  assert.equal(await down.isDisabled(), true);
  assert.equal(await shift.textContent(), "-12 semitonos");
  await resetTone.click();
  assert.deepEqual(await getSong(), seed);
  await up.click();
  await play.click();
  await up.click();
  assert.equal((await master()).paused, false);
  assert.equal((await master()).rate, 1);
  assert.equal(await page.locator("audio").getAttribute("src"), source);
  await pause.click();
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.__transposeSaveFetch = original;
    window.fetch = async (input, options) => {
      const command = decodeURIComponent(
        new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        ).pathname.slice(1),
      );
      return command === "save_practice"
        ? new Response(
            JSON.stringify("No se pudo guardar el tono de prueba."),
            {
              headers: {
                "content-type": "application/json",
                "Tauri-Response": "error",
              },
            },
          )
        : original(input, options);
    };
  });
  await save.click();
  await page
    .getByRole("alert")
    .filter({ hasText: "No se pudo guardar el tono de prueba." })
    .waitFor();
  assert.equal(await panel.evaluate((details) => details.open), false);
  assert.equal(await shift.textContent(), "+2 semitonos");
  assert.deepEqual(await getSong(), seed);
  await page.evaluate(() => {
    window.fetch = window.__transposeSaveFetch;
    delete window.__transposeSaveFetch;
  });
  await save.click();
  await save.waitFor({ state: "hidden" });
  assert.equal(await panel.evaluate((details) => details.open), false);
  const quickSaved = await getSong();
  assert.equal(quickSaved.practice.transpose, 2);
  assert.deepEqual(quickSaved.edits, seed.edits);
  assert.deepEqual(quickSaved.chords, seed.chords);
  assert.deepEqual(quickSaved.analysis, seed.analysis);
  await page.reload();
  await captureJobs();
  await openSong();
  assert.equal(await shift.textContent(), "+2 semitonos");
  assert.deepEqual(await sheetLabels(), ["D", "F#m", "G", "Gm"]);
  await screen("00-transposicion-directa");
  await page.setViewportSize({ width: 980, height: 780 });
  await up.click();
  await save.waitFor();
  const bar = page.getByRole("group", {
    name: "Transponer acordes",
    exact: true,
  });
  assert.equal(
    await bar.evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  );
  await screen("00-transposicion-980");
  await page.setViewportSize({ width: 1280, height: 900 });
  await resetTone.click();
  await save.click();
  await save.waitFor({ state: "hidden" });
  seed = await getSong();
  assert.equal(seed.practice.transpose, 0);
  assert.deepEqual(seed.edits, quickSaved.edits);
  test(
    "Transposición directa con Herramientas cerrado: ambos sentidos, límites, vistas, teclado, audio y guardado/reapertura",
  );
  await screen("01-hoja");
  await panel.locator("summary").focus();
  await page.keyboard.press("Enter");
  await tab("Repetir").focus();
  await page.keyboard.press("ArrowRight");
  assert(
    await tab("Tono").evaluate((element) => element === document.activeElement),
  );
  assert.equal(await tab("Tono").getAttribute("aria-selected"), "true");
  await page.keyboard.press("End");
  assert.equal(await tab("Secciones").getAttribute("aria-selected"), "true");
  await page.keyboard.press("Home");
  assert.equal(await tab("Repetir").getAttribute("aria-selected"), "true");
  assert.equal(await page.getByRole("tabpanel").count(), 1);
  test(
    "Panel plegado por defecto y una sola pestaña visible con navegación por teclado",
    analyzed.stage,
  );

  const repeat = checkbox("Repetir A–B");
  await seek(1000);
  await button("Marcar A").click();
  await seek(1400);
  await button("Marcar B").click();
  assert(await repeat.isDisabled());
  await seek(1500);
  await button("Marcar B").click();
  await repeat.check();
  await combo("Velocidad de reproducción").selectOption("1.25");
  await seek(1300);
  const resetLoops = (block) =>
    page.evaluate((blocked) => {
      const probe = window.__practiceVerification;
      probe.seeks.length = 0;
      probe.ended = 0;
      probe.blockFrames = blocked;
      probe.blockTimeUpdates = blocked;
    }, block);
  const waitForLoop = (start, count = 1) =>
    page.waitForFunction(
      ({ start, count }) =>
        window.__practiceVerification.seeks.filter(
          (value) => Math.abs(value - start) < 0.06,
        ).length >= count,
      { start, count },
      { polling: 25 },
    );
  await resetLoops(false);
  await play.click();
  await waitForLoop(1, 2);
  assert.equal((await master()).rate, 1.25);
  assert.equal((await master()).paused, false);
  await pause.click();
  await seek(11300);
  await button("Marcar A").click();
  await seek(12000);
  await button("Marcar B").click();
  await repeat.check();
  await seek(11600);
  await resetLoops(true);
  await play.click();
  await waitForLoop(11.3);
  await page.waitForFunction(
    () => {
      const audio = document.querySelector("audio");
      return (
        window.__practiceVerification.ended > 0 &&
        !audio.paused &&
        audio.currentTime < 11.95
      );
    },
    null,
    { polling: 25 },
  );
  await pause.click();
  await resetLoops(false);
  await screen("02-bucle");
  await button("Quitar marcas").click();
  assert.equal(await save.count(), 0);
  test(
    "Bucle A–B real a 1.25×, mínimo de 500 ms y reinicio EOF sin RAF ni timeupdate",
  );

  await openPanel("Tono");
  await seek(0);
  await page.locator('.chord-sheet button[data-chord="C"]').waitFor();
  await combo("Transposición").selectOption("2");
  assert.equal(await shift.textContent(), "+2 semitonos");
  await page.locator('.chord-sheet button[data-chord="D"]').waitFor();
  await combo("Cejilla").selectOption("1");
  await up.click();
  assert.equal(await combo("Transposición").inputValue(), "3");
  await page.locator('.chord-sheet button[data-chord="D"]').waitFor();
  await resetTone.click();
  assert.equal(await combo("Cejilla").inputValue(), "1");
  assert.equal(await combo("Transposición").inputValue(), "0");
  await page.locator('.chord-sheet button[data-chord="B"]').waitFor();
  await combo("Transposición").selectOption("2");
  const transposed = page.locator('.chord-sheet button[data-chord="C#"]');
  await transposed.waitFor();
  await transposed.hover();
  await page
    .getByRole("tooltip", { name: "Cómo tocar C#", exact: true })
    .waitFor();
  assert.equal(await page.getByRole("tooltip").locator("svg").count(), 1);
  await screen("03-tono");
  await page.mouse.move(1, 1);
  await button("Editar resultado").click();
  assert.equal(await text("Acorde 1").inputValue(), "C");
  await button("Acompañamiento").click();
  await save.waitFor();
  await openPanel("Tono");
  await save.waitFor();
  assert.deepEqual(await getSong(), seed);
  test(
    "Transposición y cejilla cambian guía y diagrama con editor y JSON originales",
  );

  await combo("Formato de exportación").selectOption("pdf");
  await button("Exportar PDF").click();
  await page
    .getByText("Guarda la práctica antes de exportar.", { exact: true })
    .waitFor();
  const back = button("Tu biblioteca");
  assert.deepEqual(await getSong(), seed);
  test("Exportar exige guardado explícito");

  await openPanel("Ritmo");
  await button("Estimar BPM").click();
  await page
    .getByRole("status")
    .filter({ hasText: /Confianza del pulso estimado/ })
    .waitFor();
  const estimated = Number(await spin("BPM").inputValue());
  assert(Math.abs(estimated - 120) < 3, `BPM estimado: ${estimated}`);
  const estimateOffset = Number(await spin("Primer pulso (s)").inputValue());
  assert(
    estimateOffset > 0.04 && estimateOffset < 0.2,
    `Primer pulso estimado: ${estimateOffset}`,
  );
  const tap = button("Marcar pulso");
  for (let i = 0; i < 4; i++) {
    if (i) await delay(560);
    await tap.click();
  }
  const tapped = Number(await spin("BPM").inputValue());
  assert(tapped > 82 && tapped < 113, `BPM marcado: ${tapped}`);
  await spin("BPM").fill("120");
  await combo("Compás").selectOption("3/4");
  await seek(200);
  await button("Fijar primer pulso aquí").click();
  assert.equal(await spin("Primer pulso (s)").inputValue(), "0.2");
  const grid = page.locator(".beat-grid line");
  assert.equal(await grid.count(), 24);
  assert.equal(await grid.nth(0).getAttribute("data-beat"), "bar");
  assert.equal(await grid.nth(1).getAttribute("data-beat"), "pulse");
  assert.equal(await grid.nth(2).getAttribute("data-beat"), "pulse");
  assert.equal(await grid.nth(3).getAttribute("data-beat"), "bar");
  await checkbox("Mostrar rejilla").uncheck();
  assert.equal(await grid.count(), 0);
  await checkbox("Mostrar rejilla").check();
  await checkbox("Metrónomo").check();
  const clicks = () =>
    page.evaluate(() => window.__practiceVerification.clicks);
  await play.click();
  await page.waitForFunction(
    () => window.__practiceVerification.clicks.length >= 5,
  );
  const initialClicks = await clicks();
  assert(
    initialClicks.some(({ hz }) => hz === 1320),
    "Falta un pulso acentuado",
  );
  assert(
    initialClicks.some(({ hz }) => hz === 880),
    "Falta un pulso regular",
  );
  for (const event of initialClicks.slice(1)) assert.equal(event.rate, 1.25);
  const elapsed = initialClicks.at(-1).when - initialClicks.at(-2).when;
  assert(
    Math.abs(elapsed - 0.4) < 0.075,
    `Intervalo del metrónomo a 1.25×: ${elapsed}`,
  );
  await seek(3400);
  await page.waitForFunction(() =>
    window.__practiceVerification.clicks.some(
      ({ mediaTime }) => mediaTime > 3.4,
    ),
  );
  const lastClick = (await clicks()).find(({ mediaTime }) => mediaTime > 3.4);
  const pulse =
    lastClick.mediaTime + (lastClick.when - lastClick.now) * lastClick.rate;
  assert(Math.abs(pulse - 3.7) < 0.075, `El pulso tras el seek fue ${pulse} s`);
  await pause.click();
  const pausedCount = (await clicks()).length;
  await delay(700);
  assert.equal((await clicks()).length, pausedCount);
  assert.equal(await page.getByTestId("metronome-beat").innerText(), "—/3");
  await screen("04-ritmo");
  await checkbox("Metrónomo").uncheck();
  assert.deepEqual(await getSong(), seed);
  test(
    "Estimación BPM 120, pulso manual, rejilla 3/4 y Web Audio sincronizado al seek, velocidad y pausa",
    {
      estimated,
      estimateOffset,
      tapped,
      elapsed,
      pulse,
    },
  );

  await openPanel("Secciones");
  const addSection = async (title, seconds) => {
    await button("Agregar sección aquí").click();
    await text("Título de la sección").fill(title);
    await spin("Inicio (s)").fill(seconds);
    await button("Añadir sección").click();
  };
  await addSection("Verso provisional", "2.5");
  await addSection("Para eliminar", "5.1");
  const markerTitle = "Estribillo cálido";
  const markerButton = page.getByRole("button", {
    name: new RegExp(`^\\S+ ${markerTitle}$`),
  });
  await button("Editar sección Verso provisional").click();
  await text("Título de la sección").fill(markerTitle);
  await spin("Inicio (s)").fill("3.25");
  await button("Aplicar cambios").click();
  await button("Eliminar sección Para eliminar").click();
  assert.equal(
    await page
      .getByRole("list", { name: "Marcadores de secciones" })
      .getByRole("listitem")
      .count(),
    1,
  );
  await seek(0);
  await markerButton.click();
  assert.equal((await master()).time, 3.25);
  const jump = combo("Ir a sección");
  const markerOption = jump.getByRole("option", {
    name: new RegExp(markerTitle),
  });
  const markerId = await markerOption.getAttribute("value");
  await seek(0);
  await jump.selectOption(markerId);
  assert.equal((await master()).time, 3.25);
  await screen("05-secciones");
  await save.click();
  await page
    .getByRole("status")
    .filter({ hasText: "Práctica guardada." })
    .waitFor();
  await panel
    .getByText("Cambios sin guardar", { exact: true })
    .waitFor({ state: "hidden" });
  const saved = await getSong();
  assert.equal(saved.revision, seed.revision);
  assert.equal(saved.practice_revision, seed.practice_revision + 1);
  assert.deepEqual(saved.edits, seed.edits);
  assert.deepEqual(saved.chords, raw.chords);
  assert.deepEqual(saved.analysis, raw.analysis);
  assert.deepEqual(saved.practice.markers, [
    { id: markerId, start_ms: 3250, title: markerTitle },
  ]);
  assert.deepEqual(
    [
      saved.practice.transpose,
      saved.practice.capo,
      saved.practice.bpm,
      saved.practice.beats_per_bar,
      saved.practice.beat_offset_ms,
    ],
    [2, 1, 120, 3, 200],
  );
  await page.reload();
  await captureJobs();
  await openSong();
  assert.equal(await panel.evaluate((details) => details.open), false);
  await openPanel("Secciones");
  await markerButton.waitFor();
  await openPanel("Tono");
  assert.equal(await combo("Cejilla").inputValue(), "1");
  assert.equal(await combo("Transposición").inputValue(), "2");
  test(
    "Marcadores creados, editados, eliminados y navegables, guardado independiente y reapertura",
  );

  await openPanel("Revisar");
  const list = page.getByRole("list", { name: "Acordes por revisar" });
  const entry = (label) =>
    list
      .getByRole("listitem")
      .filter({ has: page.getByText(label, { exact: true }) });
  await entry("Em").waitFor();
  await entry("Sin confirmar").waitFor();
  await entry("Fm").waitFor();
  assert.equal(await list.getByRole("listitem").count(), 3);
  const liveReview = page.getByText("Revisión en bucle", { exact: true });
  for (const [label, expectedStart] of [
    ["Em", 2.6],
    ["Sin confirmar", 10.6],
    ["Fm", 11.5],
  ]) {
    await resetLoops(false);
    await entry(label)
      .getByRole("button", { name: "Escuchar en bucle" })
      .click();
    await liveReview.waitFor();
    await waitForLoop(expectedStart, 2);
    assert.equal((await master()).paused, false, label);
    await pause.click();
    await liveReview.waitFor({ state: "hidden" });
    assert.equal(await save.count(), 0);
    assert.deepEqual((await getSong()).practice, saved.practice);
  }
  await screen("06-revisar");
  await entry("Em")
    .getByRole("button", { name: "Corregir", exact: true })
    .click();
  assert.equal(await text("Acorde corregido").inputValue(), "Em");
  await text("Acorde corregido").fill("Am");
  await button("Guardar acorde").click();
  await entry("Em").waitFor({ state: "hidden" });
  const corrected = await getSong();
  assert.equal(corrected.edits.chords[1].label, "Am");
  assert.equal(corrected.edits.chords[1].score, 1);
  assert.equal(corrected.edits.chords[1].evidence_kind, "manual");
  assert.equal(corrected.edits.chords[1].engine_version, "manual");
  assert.deepEqual(corrected.chords, raw.chords);
  assert.deepEqual(corrected.practice, saved.practice);
  await entry("Fm")
    .getByRole("button", { name: "Corregir", exact: true })
    .click();
  await text("Acorde corregido").fill("D#m");
  await button("Historial de revisiones").click();
  const history = page.getByRole("dialog", { name: "Historial", exact: true });
  await history
    .getByRole("button", { name: new RegExp(`^Revisión ${seed.revision} `) })
    .click();
  await history
    .getByRole("button", { name: "Recuperar esta revisión", exact: true })
    .click();
  await history.waitFor({ state: "hidden" });
  await text("Acorde corregido").waitFor({ state: "hidden" });
  const restored = await getSong();
  assert.equal(restored.edits.chords[1].label, "Em");
  assert.equal(restored.edits.chords[4].label, "Fm");
  assert.deepEqual(restored.practice, saved.practice);
  test(
    "Revisión de acorde incierto, N y final de 50 ms: bucle transitorio, evidencia manual y borrador limpio al restaurar historial",
  );

  for (const [format, label] of [
    ["pdf", "PDF"],
    ["chordpro", "ChordPro"],
    ["json", "JSON"],
  ]) {
    await combo("Formato de exportación").selectOption(format);
    assert(await button(`Exportar ${label}`).isEnabled());
    const destination = path.join(output, `${title}.${format}`);
    // Native save dialogs are outside WebView2; exercise the same Rust command with a test destination.
    await invoke("export_song", { id, format, destination });
    artifacts[format] = destination;
  }
  const pdf = await fs.readFile(artifacts.pdf);
  assert.match(pdf.subarray(0, 12).toString("ascii"), /^%PDF-\d\.\d/);
  assert.match(pdf.subarray(-48).toString("ascii"), /%%EOF\s*$/);
  const chordpro = await fs.readFile(artifacts.chordpro, "utf8");
  for (const directive of [
    `{title: ${title}}`,
    "{capo: 1}",
    "{time: 3/4}",
    "{tempo: 120}",
    "{comment: Transposición +2 semitonos}",
    markerTitle,
  ])
    assert(chordpro.includes(directive), chordpro);
  assert.match(
    chordpro,
    /\[C#\]Canción niña \[Fm\]canta con \[F#\]corazón y mucha \[F#m\]emoción/u,
  );
  const exportedJson = JSON.parse(await fs.readFile(artifacts.json, "utf8"));
  assert.deepEqual(exportedJson, restored);
  assert.deepEqual(exportedJson.chords, raw.chords);
  assert.deepEqual(exportedJson.edits, seed.edits);
  test(
    "PDF nativo válido, ChordPro con Unicode, posiciones y metadatos, y JSON crudo idéntico",
    artifacts,
  );

  await openPanel("Tono");
  await combo("Transposición").selectOption("3");
  await checkbox("También transcribir la letra").uncheck();
  const reanalysis = await startUiJob(
    () => button("Volver a analizar").click(),
    id,
  );
  await finish(reanalysis.job_id, "completed", 60000);
  const reanalyzed = await getSong();
  assert.deepEqual(reanalyzed.practice, saved.practice);
  assert.deepEqual(reanalyzed.edits, seed.edits);
  assert.notEqual(reanalyzed.analysis.run_id, raw.analysis.run_id);
  await save.waitFor();
  assert.equal(await combo("Transposición").inputValue(), "3");
  test(
    "Reanalizar conserva marcadores guardados y mantiene pendiente la transposición sin guardarla",
  );

  await openPanel("Pistas");
  const prepare = button("Preparar pistas");
  const mix = checkbox("Mezclar pistas");
  assert(await mix.isDisabled());
  assert.equal((await boot()).settings.separate_sources, false);
  const cancelled = await startUiJob(() => prepare.click(), id);
  await until(
    async () =>
      (await jobs()).some(
        (job) => job.job_id === cancelled.job_id && job.stage === "separating",
      ),
    "inicio de separación local",
  );
  await page
    .locator(".analysis-panel")
    .getByRole("button", { name: "Cancelar", exact: true })
    .click();
  await finish(cancelled.job_id, "cancelled");
  assert.deepEqual(await getSong(), reanalyzed);
  await assert.rejects(
    () => invoke("get_stem_tracks", { id }),
    /aún no están preparadas/,
  );

  const prep = await startUiJob(() => prepare.click(), id);
  await finish(prep.job_id);
  const separated = await getSong();
  const stemMetadata = (song) => song.analysis.separation.practice;
  const separatedMetadata = stemMetadata(separated);
  assert.equal(separatedMetadata.cache_hit, false);
  assert(
    separatedMetadata.engine.startsWith("htdemucs"),
    separatedMetadata.engine,
  );
  assert.equal(separatedMetadata.preparation_id, prep.job_id);
  const assertPreservedByStems = (song) => {
    assert.equal(song.analysis.run_id, reanalyzed.analysis.run_id);
    assert.deepEqual(song.chords, reanalyzed.chords);
    assert.deepEqual(song.lyrics, reanalyzed.lyrics);
    assert.deepEqual(song.edits, reanalyzed.edits);
    assert.deepEqual(song.practice, reanalyzed.practice);
    assert.equal(song.practice_revision, reanalyzed.practice_revision);
  };
  assertPreservedByStems(separated);
  const tracks = await invoke("get_stem_tracks", { id });
  assert.deepEqual(tracks.map((track) => track.name).sort(), [
    "bass",
    "drums",
    "other",
    "vocals",
  ]);
  for (const track of tracks) {
    assert(within(dataDir, track.path), track.path);
    const handle = await fs.open(track.path, "r");
    try {
      const header = Buffer.alloc(12);
      await handle.read(header);
      assert.equal(header.toString("ascii", 0, 4), "RIFF");
      assert.equal(header.toString("ascii", 8, 12), "WAVE");
    } finally {
      await handle.close();
    }
  }
  await openPanel("Tono");
  assert.equal(await combo("Transposición").inputValue(), "3");
  await save.waitFor();
  await combo("Transposición").selectOption("2");
  assert.equal(await save.count(), 0);
  await openPanel("Pistas");
  await until(() => mix.isEnabled(), "mezclador disponible");

  const reused = await invoke("prepare_stems", { id });
  await finish(reused.job_id);
  const cached = await getSong();
  const cachedMetadata = stemMetadata(cached);
  assertPreservedByStems(cached);
  assert.equal(cachedMetadata.cache_key, separatedMetadata.cache_key);
  assert.equal(cachedMetadata.report_sha256, separatedMetadata.report_sha256);
  assert.equal(cachedMetadata.cache_hit, true);
  assert.equal((await boot()).settings.separate_sources, false);
  test(
    "Demucs local cancelable, cuatro WAV validados y caché reutilizada sin reanálisis ni guardado de práctica",
    {
      engine: cachedMetadata.engine,
      tracks: tracks.map(({ name }) => name),
    },
  );

  const readMix = () =>
    page.evaluate(() => {
      const master = document.querySelector("audio");
      return {
        master: {
          time: master.currentTime,
          muted: master.muted,
          paused: master.paused,
        },
        tracks: window.__practiceVerification.media
          .filter((audio) => audio.getAttribute("src"))
          .map((audio) => ({
            name: decodeURIComponent(new URL(audio.src).pathname).match(
              /(vocals|bass|drums|other)\.wav$/,
            )?.[1],
            time: audio.currentTime,
            paused: audio.paused,
            rate: audio.playbackRate,
            volume: audio.volume,
            readyState: audio.readyState,
          })),
      };
    });
  const waitForMixedPlayback = () =>
    until(async () => {
      const channels = await readMix();
      return (
        channels.master.muted &&
        !channels.master.paused &&
        channels.tracks.length === 4 &&
        channels.tracks.every(
          (track) => !track.paused && track.readyState >= 3,
        ) &&
        channels
      );
    }, "reproducción de las cuatro pistas");
  await until(
    () => mix.isEnabled(),
    "mezclador disponible tras reutilizar caché",
  );
  await mix.check();
  const gain = slider("Volumen de voz");
  await gain.fill("0.25");
  await slider("Volumen de batería").fill("0");
  await slider("Volumen de bajo").fill("0.65");
  await combo("Velocidad de reproducción").selectOption("0.75");
  await seek(2100);
  await play.click();
  const playingMix = await waitForMixedPlayback();
  assert.deepEqual(
    Object.fromEntries(
      playingMix.tracks.map(({ name, volume }) => [name, volume]),
    ),
    {
      vocals: 0.25,
      bass: 0.65,
      drums: 0,
      other: 1,
    },
  );
  assert(playingMix.tracks.every(({ rate }) => rate === 0.75));
  assert(
    playingMix.tracks.every(
      ({ time }) => Math.abs(time - playingMix.master.time) < 0.2,
    ),
  );
  await seek(6400);
  await until(async () => {
    const channels = await readMix();
    return (
      channels.tracks.length === 4 &&
      channels.tracks.every(
        ({ time, paused }) =>
          time > 6.2 && !paused && Math.abs(time - channels.master.time) < 0.2,
      )
    );
  }, "seek sincronizado de las cuatro pistas");
  await pause.click();
  await until(
    async () => (await readMix()).tracks.every(({ paused }) => paused),
    "pausa de las pistas",
  );
  await screen("07-pistas");
  await play.click();
  await waitForMixedPlayback();
  const stalledAt = (await master()).time;
  await page.evaluate(() => {
    const voice = window.__practiceVerification.media.find((audio) =>
      audio.getAttribute("src"),
    );
    Object.defineProperty(voice, "readyState", {
      configurable: true,
      value: 2,
    });
    voice.dispatchEvent(new Event("waiting"));
    delete voice.readyState;
  });
  await page
    .getByRole("alert")
    .filter({ hasText: /Se conserva el audio original/ })
    .waitFor();
  await until(async () => {
    const state = await master();
    return !state.muted && !state.paused && state.time > stalledAt + 0.15;
  }, "audio original tras el bloqueo simulado de una pista");
  await pause.click();
  assert.equal(await mix.isChecked(), false);
  assert.equal((await readMix()).tracks.length, 0);
  test(
    "Mezclador por streaming con niveles individuales, velocidad, seek, pausa y retorno al audio original",
  );

  const voiceFile = tracks.find(({ name }) => name === "vocals").path;
  assert(within(dataDir, voiceFile));
  await fs.rename(voiceFile, path.join(dataDir, "vocals-before-repair.wav"));
  await assert.rejects(() => invoke("get_stem_tracks", { id }));
  await back.click();
  await openSong();
  const tracksAlert = panel.locator('[role="alert"]');
  assert.equal(await panel.evaluate((details) => details.open), false);
  await play.click();
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0.6,
  );
  await pause.click();
  assert.equal(
    await tracksAlert.count(),
    0,
    "La caché dañada no debe validarse antes de abrir Pistas",
  );
  await openPanel("Pistas");
  await tracksAlert.waitFor();
  const repair = await startUiJob(() => prepare.click(), id);
  await finish(repair.job_id);
  const repaired = await getSong();
  const repairedMetadata = stemMetadata(repaired);
  assertPreservedByStems(repaired);
  assert.equal(repairedMetadata.cache_key, cachedMetadata.cache_key);
  assert.equal(repairedMetadata.cache_hit, false);
  assert.equal(repairedMetadata.preparation_id, repair.job_id);
  assert.deepEqual(await invoke("get_stem_tracks", { id }), tracks);
  await until(
    () => mix.isEnabled(),
    "mezclador disponible después de reparar la misma clave",
  );
  await mix.check();
  await play.click();
  await waitForMixedPlayback();
  await pause.click();
  test(
    "Validación de caché al abrir Pistas, reparación con la misma clave y reproducción en la misma ventana",
  );

  await openPanel("Tono");
  await combo("Transposición").selectOption("4");
  await save.waitFor();
  await back.click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Cambios sin guardar",
    exact: true,
  });
  await confirmation.waitFor();
  const keep = confirmation.getByRole("button", {
    name: "Conservar cambios",
    exact: true,
  });
  assert(await keep.evaluate((element) => element === document.activeElement));
  await screen("08-cambios-sin-guardar");
  await keep.click();
  await confirmation.waitFor({ state: "hidden" });
  assert(
    await page.getByRole("heading", { name: title, exact: true }).isVisible(),
  );
  assert.equal(await combo("Transposición").inputValue(), "4");
  assert.deepEqual((await getSong()).practice, saved.practice);
  await back.click();
  await confirmation.waitFor();
  await page.keyboard.press("Escape");
  await confirmation.waitFor({ state: "hidden" });
  assert(await back.evaluate((element) => element === document.activeElement));
  assert.equal(await combo("Transposición").inputValue(), "4");
  await back.click();
  await confirmation
    .getByRole("button", { name: "Descartar cambios", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Selecciona una canción", exact: true })
    .waitFor();
  await openSong();
  await openPanel("Tono");
  assert.equal(await combo("Transposición").inputValue(), "2");
  test(
    "El diálogo de navegación permite conservar o descartar sin guardar el borrador",
  );

  await openPanel("Repetir");
  await seek(1000);
  await page.evaluate(() => {
    window.__practiceVerification.blockTimeUpdates = true;
  });
  const waitForAudioTime = (time) =>
    page.waitForFunction(
      (seconds) => document.querySelector("audio").currentTime > seconds,
      time,
      { polling: 25 },
    );
  await play.click();
  await waitForAudioTime(1.65);
  await button("Marcar A").click();
  await waitForAudioTime(2.35);
  await button("Marcar B").click();
  await openPanel("Ritmo");
  await button("Fijar primer pulso aquí").click();
  const offset = Math.round(
    Number(await spin("Primer pulso (s)").inputValue()) * 1000,
  );
  await openPanel("Secciones");
  await button("Agregar sección aquí").click();
  const markerStart = Math.round(
    Number(await spin("Inicio (s)").inputValue()) * 1000,
  );
  await page
    .getByRole("tabpanel", { name: "Secciones" })
    .getByRole("button", { name: "Cancelar", exact: true })
    .click();
  await pause.click();
  await page.evaluate(() => {
    window.__practiceVerification.blockTimeUpdates = false;
  });
  const marks = await page.evaluate(() => window.__practiceVerification.marks);
  for (const { paused, ms, shownMs } of Object.values(marks)) {
    assert.equal(paused, false);
    assert(
      ms - shownMs > 500,
      `El ensayo debe diferir del reloj de la interfaz: ${ms} vs ${shownMs}`,
    );
  }
  await save.click();
  await page
    .getByRole("status")
    .filter({ hasText: "Práctica guardada." })
    .waitFor();
  const exactPractice = (await getSong()).practice;
  for (const [action, recorded] of [
    ["Marcar A", exactPractice.loop_start_ms],
    ["Marcar B", exactPractice.loop_end_ms],
    ["Fijar primer pulso aquí", offset],
    ["Agregar sección aquí", markerStart],
  ]) {
    assert(
      Math.abs(marks[action].ms - recorded) <= 12,
      `${action}: ${recorded} vs ${marks[action].ms} ms`,
    );
  }
  assert.equal(exactPractice.beat_offset_ms, offset);
  assert.deepEqual(exactPractice.markers, saved.practice.markers);
  test(
    "A, B, primer pulso y sección capturan el reloj real con la interfaz desfasada",
    marks,
  );

  await openPanel("Tono");
  await combo("Transposición").selectOption("4");
  await save.waitFor();
  await requestWindowsClose(child);
  await keep.waitFor();
  await keep.click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(child.exitCode, null);
  assert.equal(await combo("Transposición").inputValue(), "4");
  await openPanel("Pistas");
  await fs.rename(voiceFile, path.join(dataDir, "vocals-before-close.wav"));
  const closingJob = await invoke("prepare_stems", { id });
  const cacheDirectory = path.join(dataDir, "cache", "separation");
  const stagingDirectories = async () =>
    (await fs.readdir(cacheDirectory)).filter((entry) =>
      entry.startsWith(".separation-"),
    );
  await until(
    async () => (await stagingDirectories()).length > 0,
    "montaje temporal del trabajo Demucs al cerrar",
  );
  await requestWindowsClose(child);
  await keep.waitFor();
  await keep.click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(child.exitCode, null);
  assert.equal(
    (await boot()).current_job?.job_id,
    closingJob.job_id,
    "Conservar cambios debe mantener el trabajo en curso",
  );
  await requestWindowsClose(child);
  await confirmation
    .getByRole("button", { name: "Descartar cambios", exact: true })
    .click();
  await until(
    () => child.exitCode !== null,
    "salida nativa tras descartar y detener Demucs",
    20000,
  );
  assert.equal(child.exitCode, 0);
  assert.deepEqual(
    await stagingDirectories(),
    [],
    "El cierre debe esperar la limpieza del trabajo de audio",
  );
  test(
    "Cerrar la ventana conserva el borrador y el trabajo hasta descartar; sale tras limpiar Demucs",
  );

  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  test("Sin errores JavaScript ni solicitudes externas");

  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        passed: true,
        checks,
        errors,
        external,
        artifacts,
        output,
        executable,
        dataDir,
        verifyBundled,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: true, checks: checks.length, output, artifacts }),
  );
} catch (error) {
  await page
    ?.screenshot({ path: path.join(output, "failure.png"), timeout: 2500 })
    .catch(() => {});
  const playback = await page
    ?.evaluate(() => {
      const probe = window.__practiceVerification;
      const audio = document.querySelector("audio");
      return (
        probe && {
          jobs: probe.jobs,
          seeks: probe.seeks,
          clicks: probe.clicks,
          marks: probe.marks,
          ended: probe.ended,
          audio: audio && {
            time: audio.currentTime,
            paused: audio.paused,
            ended: audio.ended,
            muted: audio.muted,
          },
        }
      );
    })
    .catch(() => null);
  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        passed: false,
        error: String(error),
        checks,
        errors,
        external,
        artifacts,
        output,
        executable,
        dataDir,
        verifyBundled,
        playback,
      },
      null,
      2,
    ),
  );
  console.error(`Evidencia: ${output}`);
  throw error;
} finally {
  await browser?.close().catch(() => {});
  child?.kill();
  await log?.close();
}
