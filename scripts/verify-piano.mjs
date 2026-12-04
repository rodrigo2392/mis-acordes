import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { generateFixture } from "./generate-fixture.mjs";
import { portableLayout } from "./portable-layout.mjs";

const root = path.resolve(import.meta.dirname, "..");
const runId = Date.now().toString();
const dataDir = path.join(root, ".local", `piano-${runId}`);
const output = path.join(root, "test-results", `piano-${runId}`);
const executable = process.env.MIS_ACORDES_TEST_EXECUTABLE ?? portableLayout(root, process.platform, process.arch).executable;
const port = Number(process.env.MIS_ACORDES_CDP_PORT ?? 9437);
await fs.mkdir(output, { recursive: true });
const log = await fs.open(path.join(output, "application.log"), "w");
const child = spawn(executable, [], {
  cwd: process.env.TEMP ?? path.dirname(executable),
  windowsHide: true,
  env: {
    ...process.env,
    MIS_ACORDES_DATA_DIR: dataDir,
    MIS_ACORDES_RUNTIME_DIR: process.env.MIS_ACORDES_VERIFY_BUNDLED === "1" ? undefined : path.join(root, ".local/runtime"),
    WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=http://localhost:${port}`,
  },
  stdio: ["ignore", log.fd, log.fd],
});
let browser, page;
const checks = [], errors = [], external = [];
const check = (name) => { checks.push(name); console.log(`PASS ${name}`); };
try {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(`App exited ${child.exitCode}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? await context.waitForEvent("page");
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !/^https?:\/\/(tauri|asset|ipc)\.localhost/.test(r.url()) && !r.url().startsWith("http://127.0.0.1:")) external.push(r.url());
  });
  await page.getByRole("heading", { name: "Abre una canción", exact: true }).waitFor();
  const select = page.locator(".app-toolbar").getByRole("combobox", { name: "Instrumento", exact: true });
  assert.equal(await select.inputValue(), "guitar");
  await select.selectOption("piano");
  await page.reload();
  await select.waitFor();
  assert.equal(await select.inputValue(), "piano");
  check("Guitarra por defecto y preferencia Piano conservada al recargar");

  const bankButton = page.getByRole("button", { name: "Acordes", exact: true });
  await bankButton.click();
  const dialog = page.getByRole("dialog", { name: "Banco de acordes" });
  await dialog.waitFor();
  assert.equal(await dialog.locator(".chord-bank-item").count(), 60);
  assert.equal(await dialog.locator(".chord-diagram").count(), 0);
  const search = dialog.getByRole("textbox", { name: "Buscar acorde" });
  const detail = dialog.locator(".chord-bank-detail");
  for (const [label, notes, midi] of [
    ["C", "Do · Mi · Sol", [60, 64, 67]],
    ["Fm", "Fa · Lab · Do", [65, 68, 72]],
    ["Sib", "Sib · Re · Fa", [70, 74, 77]],
    ["CM7", "Do · Mi · Sol · Si", [60, 64, 67, 71]],
    ["Cm7", "Do · Mib · Sol · Sib", [60, 63, 67, 70]],
  ]) {
    await search.fill(label);
    await page.waitForFunction(({ notes }) => document.querySelector(".chord-bank-detail .piano-note-names")?.textContent === notes, { notes });
    const active = await detail.locator('[data-active="true"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-midi"))).sort((a, b) => a - b));
    assert.deepEqual(active, midi);
  }
  await search.fill("C/E");
  await detail.getByText("Mi", { exact: true }).waitFor();
  assert.deepEqual(await detail.locator('[data-active="true"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-midi"))).sort((a, b) => a - b)), [60, 64, 67]);
  await page.screenshot({ path: path.join(output, "01-piano-bank.png") });
  await search.fill("Cdim");
  assert.equal(await dialog.locator(".piano-diagram").count(), 0);
  await search.fill("Fm");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(await bankButton.evaluate((el) => el === document.activeElement));
  check("Banco de 60 acordes: notas, bemoles, séptimas, bajo explícito, desconocidos y foco/Escape");

  const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
  const input = await generateFixture(path.join(dataDir, "Piano de prueba.wav"));
  const imported = await invoke("import_file", { path: input });
  await invoke("start_analysis", { id: imported.id, withLyrics: false });
  let song;
  for (let i = 0; i < 300; i++) {
    song = await invoke("get_song", { id: imported.id });
    if (song.duration_ms === 12000 && song.chords.length && !(await invoke("get_bootstrap")).current_job) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(song.duration_ms, 12000);
  const labels = ["C", "Fm", "N", "C/E", "Cmaj7", "Bb"];
  song = await invoke("save_edits", { id: song.id, expectedRevision: song.revision, edits: {
    chords: labels.map((label, i) => ({ label, start_ms: i * 2000, end_ms: (i + 1) * 2000, root: null, quality: null, score: 1, evidence_kind: "manual", engine_version: "test", lyric_anchor: null })),
    lyrics: [{ start_ms: 0, end_ms: 12000, text: "Una canción para tocar el piano", words: ["Una", "canción", "para", "tocar", "el", "piano"].map((text, i, words) => {
      const start_char = words.slice(0, i).join(" ").length + (i ? 1 : 0);
      return { text, start_ms: i * 2000, end_ms: (i + 1) * 2000, start_char, end_char: start_char + text.length };
    }) }],
  } });
  await page.reload();
  await page.getByRole("button", { name: /Piano de prueba/ }).click();
  const guide = page.getByRole("region", { name: "Guía de piano" });
  await guide.waitFor();
  await page.waitForFunction(() => { const a = document.querySelector("audio"); return a?.readyState >= 1; });
  const seek = async (time) => { await page.locator("audio").evaluate((a, ms) => { a.currentTime = ms / 1000; a.dispatchEvent(new Event("timeupdate")); }, time); };
  await seek(2100);
  await guide.locator(".piano-note-names").filter({ hasText: "Fa · Lab · Do" }).waitFor();
  await page.screenshot({ path: path.join(output, "02-piano-song.png") });
  await page.locator('.chord-sheet button[data-chord="Fm"]').first().focus();
  const hover = page.getByRole("tooltip", { name: "Cómo tocar Fm", exact: true });
  await hover.waitFor();
  assert.equal(await hover.locator(".piano-diagram").count(), 1);
  await page.keyboard.press("Escape");
  await hover.waitFor({ state: "hidden" });
  await seek(4100);
  await guide.getByText("Sin acorde en este tramo").waitFor();
  assert.equal(await guide.locator('[data-active="true"]').count(), 0);
  await seek(6100);
  await guide.locator(".piano-hands").getByText("Mi", { exact: true }).waitFor();
  check("Guía sincronizada, notas por mano, hover de piano y limpieza durante N");

  await seek(100);
  await page.getByRole("button", { name: "Reproducir", exact: true }).click();
  await guide.locator(".piano-note-names").filter({ hasText: "Fa · Lab · Do" }).waitFor();
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  check("El teclado cambia de C a Fm durante reproducción real");

  song = await invoke("get_song", { id: song.id });
  await invoke("save_practice", { id: song.id, expectedRevision: song.revision, settings: { ...song.practice, transpose: 4, capo: 2 } });
  await page.reload();
  await page.getByRole("button", { name: /Piano de prueba/ }).click();
  await guide.locator(".piano-note-names").filter({ hasText: "Mi · Sol# · Si" }).waitFor();
  assert.equal(await page.getByTestId("current-chord").innerText(), "E");
  await select.selectOption("guitar");
  await page.waitForFunction(() => document.querySelector('[data-testid="current-chord"]')?.textContent === "D");
  assert.equal(await guide.count(), 0);
  await select.selectOption("piano");
  await guide.waitFor();
  const savedBefore = await invoke("get_song", { id: song.id });
  const txt = path.join(dataDir, "piano.txt");
  const cho = path.join(dataDir, "piano.cho");
  const pdf = path.join(dataDir, "piano.pdf");
  const json = path.join(dataDir, "piano.json");
  for (const [format, destination] of [["txt", txt], ["chordpro", cho], ["pdf", pdf], ["json", json]]) await invoke("export_song", { id: song.id, format, destination, piano: true });
  assert.match(await fs.readFile(txt, "utf8"), /E/);
  assert.match(await fs.readFile(cho, "utf8"), /\[E\]/);
  assert.doesNotMatch(await fs.readFile(cho, "utf8"), /\{capo: 2\}/);
  assert((await fs.readFile(pdf)).subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.deepEqual(JSON.parse(await fs.readFile(json, "utf8")), savedBefore);
  assert.deepEqual(await invoke("get_song", { id: song.id }), savedBefore);
  check("Piano omite cejilla; Guitarra la recupera; TXT/ChordPro/PDF coinciden sin cambiar JSON ni práctica");

  await page.setViewportSize({ width: 960, height: 720 });
  await seek(2100);
  assert(await page.getByRole("combobox", { name: "Formato de exportación" }).evaluate((e) => e.getBoundingClientRect().width < 150));
  assert(await guide.evaluate((e) => e.scrollWidth <= e.clientWidth));
  assert(await page.locator(".chord-sheet").evaluate((e) => e.getBoundingClientRect().height > 260));
  await page.screenshot({ path: path.join(output, "03-piano-compact.png") });
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  check("Vista compacta sin desborde; sin errores JavaScript ni peticiones externas");
  await fs.writeFile(path.join(output, "result.json"), JSON.stringify({ passed: true, checks, errors, external, output, executable, dataDir }, null, 2));
  console.log(JSON.stringify({ passed: true, checks: checks.length, output }));
} catch (error) {
  await page?.screenshot({ path: path.join(output, "failure.png") }).catch(() => {});
  await fs.writeFile(path.join(output, "result.json"), JSON.stringify({ passed: false, error: String(error), checks, errors, external, output }, null, 2));
  throw error;
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  await log.close();
}
