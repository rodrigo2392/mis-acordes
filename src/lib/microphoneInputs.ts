export type MicrophoneInput = { id: string; name: string };
export const TUNER_INPUT_KEY = "mis-acordes:tuner-input:v1";

export function microphoneInputs(
  devices: readonly Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">[],
): MicrophoneInput[] {
  const result: MicrophoneInput[] = [];
  for (const device of devices) {
    if (
      device.kind !== "audioinput" ||
      !device.deviceId ||
      device.deviceId === "default" ||
      result.some((input) => input.id === device.deviceId)
    )
      continue;
    result.push({
      id: device.deviceId,
      name: device.label.trim() || `Micrófono ${result.length + 1}`,
    });
  }
  return result;
}
