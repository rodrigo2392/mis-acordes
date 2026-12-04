import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { portableLayout } from "./portable-layout.mjs";

const root = path.resolve(import.meta.dirname, "..");
const runId = Date.now().toString();
const output = path.join(root, "test-results", `tuner-${runId}`);
const dataDir = path.join(root, ".local", `tuner-${runId}`);
const executable =
  process.env.MIS_ACORDES_TEST_EXECUTABLE ??
  portableLayout(root, process.platform, process.arch).executable;
const port = Number(process.env.MIS_ACORDES_CDP_PORT ?? 9441);
await fs.mkdir(output, { recursive: true });
await fs.mkdir(dataDir, { recursive: true });
// A known signal goes through WebView2's native capture and Web Audio, not a JS analyser stub.
const rate = 48000,
  frames = rate * 4;
const wav = Buffer.alloc(44 + frames * 2);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(frames * 2, 40);
for (let i = 0; i < frames; i++)
  wav.writeInt16LE(
    Math.round(10000 * Math.sin((2 * Math.PI * 110 * i) / rate)),
    44 + i * 2,
  );
const capture = path.join(dataDir, "capture.wav");
await fs.writeFile(capture, wav);
const log = await fs.open(path.join(output, "application.log"), "w");
const child = spawn(executable, [], {
  cwd: path.dirname(executable),
  windowsHide: true,
  env: {
    ...process.env,
    MIS_ACORDES_DATA_DIR: dataDir,
    WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=http://localhost:${port} --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${capture}`,
  },
  stdio: ["ignore", log.fd, log.fd],
});
const checks = [],
  errors = [],
  external = [];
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
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? (await context.waitForEvent("page"));
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      !/^https?:\/\/(tauri|asset|ipc)\.localhost/.test(request.url()) &&
      !request.url().startsWith("http://127.0.0.1:")
    )
      external.push(request.url());
  });
  await page
    .getByRole("heading", { name: "Abre una canción", exact: true })
    .waitFor();
  await page.evaluate(() => {
    const probe = (window.__tunerProbe = {
      calls: [],
      streams: [],
      contexts: [],
    });
    const original = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    probe.capture = async (constraints) => {
      probe.calls.push(constraints);
      const stream = await original(constraints);
      probe.streams.push(stream);
      return stream;
    };
    navigator.mediaDevices.getUserMedia = probe.capture;
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(Target, args) {
        const context = new Target(...args);
        probe.contexts.push(context);
        return context;
      },
    });
  });
  const open = page.getByRole("button", { name: "Afinador", exact: true });
  const dialog = page.getByRole("dialog", { name: "Afinador de guitarra" });
  const status = dialog.getByRole("status");
  const waitText = (text) =>
    page.waitForFunction(
      (text) =>
        document.querySelector(".tuner-instruction")?.textContent === text,
      text,
    );
  const released = () =>
    page.waitForFunction(
      () =>
        window.__tunerProbe.streams.every((stream) =>
          stream.getTracks().every((track) => track.readyState === "ended"),
        ) &&
        window.__tunerProbe.contexts.every(
          (context) => context.state === "closed",
        ),
    );
  // An actual HTML audio element checks that opening the tool pauses playback.
  await page.evaluate(async () => {
    const audio = document.createElement("audio");
    audio.muted = true;
    const context = new AudioContext(),
      destination = context.createMediaStreamDestination();
    const oscillator = context.createOscillator();
    oscillator.connect(destination);
    oscillator.start();
    audio.srcObject = destination.stream;
    document.body.append(audio);
    await audio.play();
    window.__tunerProbe.player = audio;
    window.__tunerProbe.playerContext = context;
  });
  await open.click();
  await dialog.waitFor();
  assert.equal(
    await page.evaluate(() => window.__tunerProbe.player.paused),
    true,
  );
  await page.evaluate(async () => {
    window.__tunerProbe.player.remove();
    await window.__tunerProbe.playerContext.close();
  });
  assert.equal(
    await dialog.getByRole("button", { name: /^Cuerda/ }).count(),
    6,
  );
  assert.equal(await page.evaluate(() => window.__tunerProbe.calls.length), 0);
  assert(
    await dialog
      .getByRole("button", { name: "Activar micrófono" })
      .evaluate((el) => el === document.activeElement),
  );
  check(
    "Disponible sin canción; seis cuerdas, pausa y permiso solo al activar",
  );
  await page.screenshot({ path: path.join(output, "01-idle.png") });
  await dialog
    .getByRole("button", { name: "Cuerda 5: La", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await waitText("Afinada");
  assert.match(
    await dialog.locator(".tuner-frequency").innerText(),
    /110\.0 Hz/,
  );
  const constraints = await page.evaluate(() => window.__tunerProbe.calls[0]);
  assert.equal(constraints.video, false);
  assert.equal(constraints.audio.echoCancellation, false);
  check(
    "Captura nativa WebView2 de 110 Hz detectada como La afinada",
    constraints,
  );
  await page.screenshot({ path: path.join(output, "02-tuned.png") });
  await dialog
    .getByRole("button", { name: "Cuerda 6: Mi grave", exact: true })
    .click();
  await waitText("Baja el tono");
  await page.screenshot({ path: path.join(output, "03-lower.png") });
  await dialog
    .getByRole("button", { name: "Cuerda 4: Re", exact: true })
    .click();
  await waitText("Sube el tono");
  await page.screenshot({ path: path.join(output, "04-raise.png") });
  await dialog
    .getByRole("button", { name: "Cuerda 1: Mi agudo", exact: true })
    .click();
  await waitText("Comprueba la cuerda");
  assert.equal(
    await dialog.locator(".tuner-meter-track i").count(),
    1,
    "Una señal muy alejada del objetivo debe conservar la aguja en el extremo, sin aparentar cero cents",
  );
  assert.equal(
    await dialog.locator(".tuner-meter").getAttribute("aria-valuenow"),
    "-50",
  );
  check("Indicaciones subir/bajar y cuerda equivocada sin corregir octavas");
  await page.evaluate(() => {
    for (const stream of window.__tunerProbe.streams)
      for (const track of stream.getTracks()) track.enabled = false;
  });
  await waitText("Toca la cuerda al aire");
  assert.equal(await dialog.locator(".tuner-meter-track i").count(), 0);
  check("El silencio retira la lectura y la aguja");
  await dialog.getByRole("button", { name: "Detener micrófono" }).click();
  await released();
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await dialog.getByRole("button", { name: "Detener micrófono" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await released();
  assert(await open.evaluate((el) => el === document.activeElement));
  check(
    "Detener, reactivar y Escape liberan pistas/contextos y devuelven el foco",
  );

  for (const [name, expected] of [
    ["NotAllowedError", /permiso/],
    ["NotFoundError", /encontró un micrófono/],
    ["NotReadableError", /abrir el micrófono/],
  ]) {
    await page.evaluate((name) => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("test", name);
      };
    }, name);
    await open.click();
    await dialog.getByRole("button", { name: "Activar micrófono" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.match(await dialog.getByRole("alert").innerText(), expected);
    await dialog
      .getByRole("button", { name: "Reintentar micrófono" })
      .waitFor();
    await page.keyboard.press("Escape");
  }
  check(
    "Permiso denegado, dispositivo ausente y ocupado explicados con reintento",
  );
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((resolve) => {
        window.__tunerProbe.grant = resolve;
      });
  });
  await open.click();
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const stream = await window.__tunerProbe.capture({ audio: true });
    window.__tunerProbe.grant(stream);
    navigator.mediaDevices.getUserMedia = window.__tunerProbe.capture;
  });
  await released();
  check("Cerrar durante el permiso libera también la captura concedida tarde");

  // All six strings through real Web Audio oscillators and MediaStream input.
  for (const [number, name, hz] of [
    [6, "Mi grave", 82.406889],
    [5, "La", 110],
    [4, "Re", 146.832384],
    [3, "Sol", 195.997718],
    [2, "Si", 246.941651],
    [1, "Mi agudo", 329.627557],
  ]) {
    await page.evaluate((hz) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext(),
          destination = context.createMediaStreamDestination();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = hz;
        oscillator.connect(destination);
        oscillator.start();
        await context.resume();
        window.__tunerProbe.generator = context;
        window.__tunerProbe.streams.push(destination.stream);
        return destination.stream;
      };
    }, hz);
    await open.click();
    await dialog
      .getByRole("button", { name: `Cuerda ${number}: ${name}`, exact: true })
      .click();
    await dialog.getByRole("button", { name: "Activar micrófono" }).click();
    await waitText("Afinada");
    await page.keyboard.press("Escape");
    await page.evaluate(async () => window.__tunerProbe.generator.close());
    await released();
  }
  check("Seis cuerdas afinadas mediante MediaStream y Web Audio reales");
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = window.__tunerProbe.capture;
  });
  await open.click();
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await dialog.getByRole("button", { name: "Detener micrófono" }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  await dialog.getByRole("button", { name: "Activar micrófono" }).waitFor();
  await released();
  await page.keyboard.press("Escape");
  check("El evento de ocultación detiene la captura sin reactivarla al volver");
  // Two independent real MediaStream signals; only the device boundary is simulated.
  await page.evaluate(() => {
    const probe = window.__tunerProbe;
    probe.enumerate = navigator.mediaDevices.enumerateDevices.bind(
      navigator.mediaDevices,
    );
    probe.connected = [
      { kind: "audioinput", deviceId: "usb-guitar", label: "USB guitarra" },
      {
        kind: "audioinput",
        deviceId: "audio-interface",
        label: "Interfaz de audio",
      },
    ];
    probe.routed = [];
    navigator.mediaDevices.enumerateDevices = async () => probe.connected;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const id = constraints.audio.deviceId?.exact;
      if (!probe.connected.some((input) => input.deviceId === id))
        throw new DOMException(
          "Selected device missing",
          "OverconstrainedError",
        );
      probe.routed.push(id);
      const context = new AudioContext(),
        destination = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = id === "usb-guitar" ? 110 : 146.832384;
      probe.activeOscillator = oscillator;
      probe.activeInputContext = context;
      const gain = context.createGain();
      gain.gain.value = 0.1;
      oscillator.connect(gain);
      gain.connect(destination);
      oscillator.start();
      await context.resume();
      const track = destination.stream.getAudioTracks()[0],
        stop = track.stop.bind(track);
      track.getSettings = () => ({
        deviceId: id,
        sampleRate: context.sampleRate,
      });
      Object.defineProperty(track, "label", {
        value: probe.connected.find((input) => input.deviceId === id).label,
      });
      track.stop = () => {
        stop();
        void context.close();
      };
      probe.streams.push(destination.stream);
      return destination.stream;
    };
  });
  await open.click();
  await dialog.getByRole("button", { name: "Actualizar micrófonos" }).click();
  const inputSelector = dialog.getByRole("combobox", {
    name: "Micrófono",
    exact: true,
  });
  await inputSelector.selectOption("usb-guitar");
  assert.equal(await page.evaluate(() => window.__tunerProbe.routed.length), 0);
  await dialog
    .getByRole("button", { name: "Cuerda 5: La", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await waitText("Afinada");
  assert.match(
    await dialog.locator(".tuner-frequency").innerText(),
    /110\.0 Hz/,
  );
  assert(
    Number(
      await dialog
        .getByRole("meter", { name: "Nivel de entrada" })
        .getAttribute("aria-valuenow"),
    ) > 40,
  );
  await page.screenshot({ path: path.join(output, "08-multiple-inputs.png") });
  const setInputPitch = (hz) =>
    page.evaluate((hz) => {
      const probe = window.__tunerProbe;
      probe.activeOscillator.frequency.setValueAtTime(
        hz,
        probe.activeInputContext.currentTime,
      );
    }, hz);
  const needlePosition = () =>
    dialog.locator(".tuner-meter-track i").evaluate((el) => {
      const track = el.parentElement.getBoundingClientRect();
      const needle = el.getBoundingClientRect();
      return (
        ((needle.left + needle.width / 2 - track.left) / track.width) * 100
      );
    });
  const waitNeedle = (low, high) =>
    page.waitForFunction(
      ({ low, high }) => {
        const needle = document.querySelector(".tuner-meter-track i");
        const track = needle?.parentElement.getBoundingClientRect();
        const bounds = needle?.getBoundingClientRect();
        const left = bounds
          ? ((bounds.left + bounds.width / 2 - track.left) / track.width) * 100
          : NaN;
        return left >= low && left <= high;
      },
      { low, high },
    );
  await setInputPitch(108);
  await waitText("Sube el tono");
  await waitNeedle(10, 40);
  const leftNeedle = await needlePosition();
  await setInputPitch(112);
  await waitText("Baja el tono");
  await waitNeedle(60, 90);
  const rightNeedle = await needlePosition();
  await setInputPitch(165);
  await waitText("Comprueba la cuerda");
  await waitNeedle(95.8, 96.2);
  assert.equal(await dialog.getByText("Afinada", { exact: true }).count(), 0);
  assert.match(
    await dialog.locator(".tuner-frequency").innerText(),
    /Fuera de escala/,
  );
  await setInputPitch(73.4);
  await waitText("Comprueba la cuerda");
  await waitNeedle(3.8, 4.2);
  await page.screenshot({ path: path.join(output, "09-needle-offscale.png") });
  await setInputPitch(110);
  await waitText("Afinada");
  await waitNeedle(49, 51);
  check(
    "La aguja sigue una misma cuerda al variar el sonido: izquierda, derecha, ambos extremos y centro",
    {
      leftNeedle,
      rightNeedle,
      lowLimit: 4,
      highLimit: 96,
      center: await needlePosition(),
    },
  );
  const firstRoutedIndex = await page.evaluate(
    () => window.__tunerProbe.streams.length - 1,
  );
  await inputSelector.selectOption("audio-interface");
  await waitText("Baja el tono");
  assert.match(
    await dialog.locator(".tuner-frequency").innerText(),
    /146\.8 Hz/,
  );
  assert.equal(
    await page.evaluate(
      (index) =>
        window.__tunerProbe.streams[index].getAudioTracks()[0].readyState,
      firstRoutedIndex,
    ),
    "ended",
  );
  assert.deepEqual(await page.evaluate(() => window.__tunerProbe.routed), [
    "usb-guitar",
    "audio-interface",
  ]);
  check(
    "Dos micrófonos seleccionables: se abre el deviceId exacto y cambiar libera el anterior, con señal medida",
  );
  await page.evaluate(() => {
    window.__tunerProbe.streams.at(-1).getAudioTracks()[0].enabled = false;
  });
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Nivel de entrada"]')
        ?.getAttribute("aria-valuenow") === "0",
  );
  await waitText("Toca la cuerda al aire");
  check("Entrada silenciosa muestra nivel cero y retira el tono previo");
  await page.evaluate(() => {
    window.__tunerProbe.connected = window.__tunerProbe.connected.slice(0, 1);
    navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
  });
  await dialog.getByRole("alert").waitFor();
  assert.match(await dialog.getByRole("alert").innerText(), /desconectó/);
  await released();
  assert.equal(await inputSelector.inputValue(), "audio-interface");
  assert.deepEqual(await page.evaluate(() => window.__tunerProbe.routed), [
    "usb-guitar",
    "audio-interface",
  ]);
  check(
    "Desconectar actualiza la lista y detiene la captura sin elegir otro micrófono automáticamente",
  );
  await inputSelector.selectOption("usb-guitar");
  await page.keyboard.press("Escape");
  await open.click();
  assert.equal(await inputSelector.inputValue(), "usb-guitar");
  await inputSelector.selectOption("");
  await page.evaluate(() => {
    navigator.mediaDevices.enumerateDevices = async () => {
      throw new Error("Device enumeration failed");
    };
  });
  await dialog.getByRole("button", { name: "Actualizar micrófonos" }).click();
  await page.waitForFunction(() =>
    document
      .querySelector(".tuner-input-notice")
      ?.textContent.includes("No se pudo actualizar"),
  );
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = window.__tunerProbe.capture;
    navigator.mediaDevices.enumerateDevices = window.__tunerProbe.enumerate;
  });
  await dialog.getByRole("button", { name: "Actualizar micrófonos" }).click();
  await page.waitForFunction(
    () =>
      !document
        .querySelector(".tuner-input-notice")
        ?.textContent.includes("No se pudo actualizar"),
  );
  await page.keyboard.press("Escape");
  check(
    "Selección guardada al reabrir; fallo de inventario recuperable con Actualizar micrófonos",
  );
  await open.click();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
  }
  for (const [width, height] of [
    [1024, 768],
    [390, 740],
  ]) {
    await page.setViewportSize({ width, height });
    const geometry = await dialog.evaluate((el) => ({
      width: innerWidth,
      scroll: el.scrollWidth,
      client: el.clientWidth,
      right: el.getBoundingClientRect().right,
      left: el.getBoundingClientRect().left,
    }));
    assert(
      geometry.scroll <= geometry.client + 1 &&
        geometry.right <= width &&
        geometry.left >= 0,
      JSON.stringify(geometry),
    );
    if (width === 1024) {
      const toolbar = await page
        .locator(".app-toolbar")
        .evaluate((el) => ({ scroll: el.scrollWidth, width: el.clientWidth }));
      assert(toolbar.scroll <= toolbar.width + 1, JSON.stringify(toolbar));
    }
    await page.screenshot({
      path: path.join(output, `05-layout-${width}.png`),
    });
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await status.innerText(), "Activa el micrófono");
  check(
    "Foco contenido, movimiento reducido y diálogo legible a 1024×768 y 390 px",
  );
  await page.setViewportSize({ width: 1024, height: 768 });
  await dialog
    .getByRole("button", { name: "Cuerda 5: La", exact: true })
    .click();
  const fifthNote = dialog.getByRole("combobox", {
    name: "Nota para cuerda 5",
  });
  await fifthNote.selectOption("44");
  await dialog.getByRole("button", { name: "Activar micrófono" }).click();
  await waitText("Baja el tono");
  assert.match(await dialog.locator(".tuner-target").innerText(), /103\.8 Hz/);
  await fifthNote.selectOption("46");
  await waitText("Sube el tono");
  assert.match(await dialog.locator(".tuner-target").innerText(), /116\.5 Hz/);
  await fifthNote.selectOption("45");
  await waitText("Afinada");
  assert.equal(
    await page.evaluate(
      () => window.__tunerProbe.streams.at(-1).getAudioTracks()[0].readyState,
    ),
    "live",
  );
  check(
    "La misma captura de 110 Hz cambia bajar/subir/afinada según la nota elegida sin reiniciar micrófono",
  );
  await dialog.getByRole("button", { name: "Detener micrófono" }).click();
  await released();
  // Configure every string independently as D A D G A D.
  for (const [index, midi] of [
    [0, 38],
    [1, 45],
    [2, 50],
    [3, 55],
    [4, 57],
    [5, 62],
  ]) {
    await dialog.locator(".tuner-string").nth(index).click();
    await dialog
      .getByRole("combobox", {
        name: `Nota para cuerda ${6 - index}`,
        exact: true,
      })
      .selectOption(String(midi));
  }
  const stringNotes = () =>
    dialog.locator(".tuner-string > span:last-child").allTextContents();
  assert.deepEqual(await stringNotes(), ["D2", "A2", "D3", "G3", "A3", "D4"]);
  await dialog.locator(".tuner-string").first().click();
  await page.screenshot({ path: path.join(output, "06-custom-DADGAD.png") });
  await page.keyboard.press("Escape");
  await released();
  await page.reload();
  await open.waitFor();
  await open.click();
  assert.deepEqual(await stringNotes(), ["D2", "A2", "D3", "G3", "A3", "D4"]);
  assert.equal(
    await dialog
      .getByRole("combobox", { name: "Nota para cuerda 6" })
      .inputValue(),
    "38",
  );
  check(
    "Las seis notas se ajustan de forma independiente y persisten tras cerrar y recargar",
  );
  await dialog
    .getByRole("combobox", { name: "Nota para cuerda 6" })
    .selectOption("56");
  await page.setViewportSize({ width: 390, height: 740 });
  const sharpGeometry = await dialog.evaluate((el) => ({
    scroll: el.scrollWidth,
    width: el.clientWidth,
    top: el.getBoundingClientRect().top,
    bottom: el.getBoundingClientRect().bottom,
    buttonBottom: el.querySelector(".tuner-toggle").getBoundingClientRect()
      .bottom,
  }));
  assert(
    sharpGeometry.scroll <= sharpGeometry.width + 1,
    JSON.stringify(sharpGeometry),
  );
  assert(
    sharpGeometry.buttonBottom <= sharpGeometry.bottom,
    JSON.stringify(sharpGeometry),
  );
  await page.screenshot({ path: path.join(output, "07-custom-sharp-390.png") });
  await dialog.getByRole("button", { name: "Restablecer estándar" }).click();
  assert.deepEqual(await stringNotes(), ["E2", "A2", "D3", "G3", "B3", "E4"]);
  await page.keyboard.press("Escape");
  await page.reload();
  await open.waitFor();
  await open.click();
  assert.deepEqual(await stringNotes(), ["E2", "A2", "D3", "G3", "B3", "E4"]);
  check(
    "Sostenidos/bemoles y octava caben a 390 px; restablecer estándar también persiste",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  check("Sin errores JavaScript ni peticiones externas");
  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        passed: true,
        checks,
        errors,
        external,
        output,
        executable,
        capture:
          "WAV sintético de 110 Hz vía dispositivo de prueba nativo; seis osciladores vía MediaStream; no prueba acústica con guitarra física",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, checks: checks.length, output }));
} catch (error) {
  await page
    ?.screenshot({ path: path.join(output, "failure.png"), timeout: 2500 })
    .catch(() => {});
  await fs.writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      { passed: false, error: String(error), checks, errors, external, output },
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
