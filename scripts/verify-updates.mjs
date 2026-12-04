import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const currentVersion = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
).version;
const [major, minor] = currentVersion.split(".").map(Number);
const futureVersions = [1, 2, 3].map(
  (offset) => `${major}.${minor + offset}.0`,
);
const runId = Date.now().toString();
const output = path.join(root, "test-results", `updates-${runId}`);
const dataDir = path.join(root, ".local", `updates-verification-${runId}`);
const verifyBundled = process.env.MIS_ACORDES_VERIFY_BUNDLED === "1";
const executable =
  process.env.MIS_ACORDES_TEST_EXECUTABLE ??
  path.join(root, "target/debug/mis-acordes.exe");
const port = Number(process.env.MIS_ACORDES_CDP_PORT ?? 9451);
await fs.mkdir(output, { recursive: true });
const log = await fs.open(path.join(output, "application.log"), "w");
const child = spawn(executable, [], {
  cwd: verifyBundled ? (process.env.TEMP ?? path.dirname(executable)) : root,
  windowsHide: true,
  stdio: ["ignore", log.fd, log.fd],
  env: {
    ...process.env,
    MIS_ACORDES_DATA_DIR: dataDir,
    MIS_ACORDES_RUNTIME_DIR: verifyBundled
      ? undefined
      : path.join(root, ".local/runtime"),
    WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=http://localhost:${port}`,
  },
});
const checks = [],
  errors = [];
const check = (name, detail) => {
  checks.push({ name, detail });
  console.log(`PASS ${name}`);
};
let browser, page;
try {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null)
      throw new Error(`App exited ${child.exitCode}`);
    try {
      if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = browser.contexts()[0].pages()[0];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page
    .getByRole("heading", { name: "Abre una canción", exact: true })
    .waitFor();
  const invoke = (command, args = {}) =>
    page.evaluate(
      ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  const boot = await invoke("get_bootstrap");
  assert.equal(boot.settings.auto_download_updates, true);
  for (const command of ["check_app_updates", "download_app_update"]) {
    const failure = await page.evaluate(async (command) => {
      try {
        await window.__TAURI_INTERNALS__.invoke(command, { automatic: false });
        return null;
      } catch (error) {
        return String(error);
      }
    }, command);
    assert.match(failure, /Sin conexión/);
  }
  check(
    "Native IPC refuses update checks and downloads offline; legacy preferences get defaults",
  );
  await invoke("save_settings", {
    settings: { ...boot.settings, offline: false },
  });
  const live = await invoke("check_app_updates");
  assert.equal(live.current_version, currentVersion);
  assert.equal(live.error, null);
  assert(["idle", "available"].includes(live.phase));
  await invoke("save_settings", { settings: boot.settings });
  check("Actual native HTTPS query to the public GitHub repository", live);

  // Only the remote release/download transport is doubled. Actual React,
  // WebView2, settings persistence, Tauri events and layout remain live.
  await page.clock.install();
  await page.evaluate(
    ({ currentVersion, nextVersion }) => {
      const original = window.__TAURI_INTERNALS__.invoke.bind(
        window.__TAURI_INTERNALS__,
      );
      const originalFetch = window.fetch.bind(window);
      const scenario = (window.__updatesTest = {
        version: nextVersion,
        fail: true,
        sequence: 10000,
      });
      const status = (phase, downloaded_bytes = 0, error = null) => ({
        sequence: ++scenario.sequence,
        current_version: currentVersion,
        phase,
        downloaded_bytes,
        error,
        release: {
          version: scenario.version,
          asset_name: "mis-acordes-win32-x64.zip",
          size: 100,
          sha256: "a".repeat(64),
          url: `https://github.com/rodrigo2392/mis-acordes/releases/download/v${scenario.version}/mis-acordes-win32-x64.zip`,
        },
      });
      const publish = async (value) => {
        await original("plugin:event|emit", {
          event: "update-status",
          payload: value,
        });
        return value;
      };
      scenario.publish = (phase) => publish(status(phase));
      // Tauri deliberately makes invoke immutable. Double only these IPC fetch
      // responses; keep all other IPC and the actual event system intact.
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
        const reply = (value) =>
          new Response(JSON.stringify(value), {
            headers: {
              "content-type": "application/json",
              "Tauri-Response": "ok",
            },
          });
        if (command === "check_app_updates")
          return reply(await publish(status("available")));
        if (command === "download_app_update") {
          await publish(status("downloading", 25));
          await new Promise((resolve) => setTimeout(resolve, 800));
          return reply(
            await publish(
              scenario.fail
                ? status(
                    "error",
                    25,
                    "No se pudo descargar: error de conexión.",
                  )
                : status("ready", 100),
            ),
          );
        }
        return originalFetch(input, options);
      };
    },
    { currentVersion, nextVersion: futureVersions[0] },
  );
  const settingsButton = page.getByRole("button", {
    name: "Abrir ajustes",
    exact: true,
  });
  const settings = page.getByRole("dialog", { name: "Ajustes", exact: true });
  await settingsButton.click();
  await settings
    .getByLabel("Descargar actualizaciones automáticamente")
    .uncheck();
  await settings.getByRole("button", { name: "Guardar", exact: true }).click();
  await settings.waitFor({ state: "hidden" });
  assert.equal(
    (await invoke("get_bootstrap")).settings.auto_download_updates,
    false,
  );
  await page.locator(".offline-toggle").click();
  const banner = page.getByRole("region", {
    name: "Actualización de Mis Acordes",
  });
  await banner
    .getByText(`Nueva versión ${futureVersions[0]} disponible`, { exact: true })
    .waitFor();
  await page.screenshot({ path: path.join(output, "01-available.png") });
  const geometry = await page.evaluate(() => {
    const rect = (selector) => {
      const { x, y, width, height } = document
        .querySelector(selector)
        .getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      banner: rect(".update-banner"),
      main: rect(".main-content"),
      sidebar: rect(".sidebar"),
    };
  });
  assert(geometry.main.y >= geometry.banner.y + geometry.banner.height);
  assert(geometry.sidebar.y >= geometry.banner.y + geometry.banner.height);
  check(
    "New-version banner and manual download preference persist without covering the workspace",
    geometry,
  );
  await banner.getByRole("button", { name: "Descargar", exact: true }).click();
  await banner.getByRole("progressbar").waitFor();
  await page.screenshot({ path: path.join(output, "02-downloading.png") });
  await banner.getByRole("button", { name: "Reintentar descarga" }).waitFor();
  assert.match(await banner.innerText(), /error de conexión/);
  check("Download progress and recoverable error are visible");
  await page.evaluate(() => {
    window.__updatesTest.fail = false;
  });
  await banner.getByRole("button", { name: "Reintentar descarga" }).click();
  await banner
    .getByText(`Nueva versión ${futureVersions[0]} descargada`, { exact: true })
    .waitFor();
  await banner
    .getByRole("button", { name: "Abrir carpeta", exact: true })
    .waitFor();
  await page.screenshot({ path: path.join(output, "03-ready.png") });
  check(
    "Retry reaches ready state and explains portable installation without closing the app",
  );
  await banner
    .getByRole("button", { name: "Ocultar aviso de actualización" })
    .click();
  await banner.waitFor({ state: "hidden" });
  await settingsButton.click();
  await settings
    .getByRole("button", { name: "Abrir carpeta de descarga" })
    .waitFor();
  await page.evaluate((version) => {
    window.__updatesTest.version = version;
  }, futureVersions[1]);
  await settings
    .getByLabel("Descargar actualizaciones automáticamente")
    .check();
  await settings.getByRole("button", { name: "Guardar", exact: true }).click();
  await banner
    .getByText(`Nueva versión ${futureVersions[1]} descargada`, { exact: true })
    .waitFor();
  check(
    "Enabling automatic downloads fetches the next version; dismissed downloads remain in Settings",
  );
  await page.evaluate((version) => {
    window.__updatesTest.version = version;
  }, futureVersions[2]);
  await page.clock.fastForward(6 * 60 * 60 * 1000 + 1000);
  await banner
    .getByText(`Nueva versión ${futureVersions[2]} descargada`, { exact: true })
    .waitFor();
  check("The six-hour scheduled check announces and downloads another version");
  await page.locator(".offline-toggle").click();
  await page.waitForFunction(
    () =>
      document.querySelector(".offline-toggle").getAttribute("aria-pressed") ===
      "true",
  );
  await page.evaluate(() => window.__updatesTest.publish("available"));
  await banner
    .getByRole("button", { name: "Descargar", exact: true })
    .waitFor();
  assert.equal(
    await banner
      .getByRole("button", { name: "Descargar", exact: true })
      .isDisabled(),
    true,
  );
  assert.match(await banner.innerText(), /sin conexión/);
  await page.setViewportSize({ width: 980, height: 700 });
  await page.screenshot({ path: path.join(output, "04-offline-980.png") });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  check(
    "Offline state disables downloads and the banner fits the minimum window width",
  );
  assert.deepEqual(errors, []);
  const result = {
    passed: true,
    checks,
    errors,
    output,
    dataDir,
    executable,
    bundledResources: verifyBundled,
    liveGitHub: live,
    limitations:
      "UI download responses are simulated. Actual ZIP transfer, checksum, cache and cancellation are verified separately in Rust.",
  };
  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify({ passed: true, checks: checks.length, output }));
} catch (error) {
  await page
    ?.screenshot({ path: path.join(output, "failure.png") })
    .catch(() => {});
  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      { passed: false, error: String(error), checks, errors, output },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  await log.close();
}
