import { expect, it } from "vitest";
import { microphoneInputs } from "./microphoneInputs";

it("lista solo entradas seleccionables, sin duplicar la predeterminada ni incluir salidas/cámaras", () => {
  expect(
    microphoneInputs([
      { kind: "audioinput", deviceId: "default", label: "Predeterminado" },
      { kind: "audioinput", deviceId: "", label: "" },
      { kind: "audiooutput", deviceId: "speakers", label: "Altavoces" },
      { kind: "videoinput", deviceId: "camera", label: "Webcam" },
      { kind: "audioinput", deviceId: "usb-1", label: " USB guitarra " },
      { kind: "audioinput", deviceId: "usb-1", label: "USB duplicado" },
      { kind: "audioinput", deviceId: "usb-2", label: "Interfaz" },
    ]),
  ).toEqual([
    { id: "usb-1", name: "USB guitarra" },
    { id: "usb-2", name: "Interfaz" },
  ]);
});

it("ofrece nombres legibles cuando el permiso aún oculta etiquetas", () => {
  expect(
    microphoneInputs([
      { kind: "audioinput", deviceId: "opaque-1", label: "" },
      { kind: "audioinput", deviceId: "opaque-2", label: "" },
    ]),
  ).toEqual([
    { id: "opaque-1", name: "Micrófono 1" },
    { id: "opaque-2", name: "Micrófono 2" },
  ]);
});
