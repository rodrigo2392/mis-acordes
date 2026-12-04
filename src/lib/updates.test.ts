import { describe, expect, it } from "vitest";
import {
  checkForUpdates,
  acceptUpdateStatus,
  type UpdateStatus,
  type UpdateTransport,
} from "./updates";

const available: UpdateStatus = {
  sequence: 1,
  current_version: "0.1.0",
  phase: "available",
  downloaded_bytes: 0,
  error: null,
  release: {
    version: "0.2.0",
    asset_name: "mis-acordes-win32-x64.zip",
    size: 3,
    sha256: "abc",
    url: "https://github.com/rodrigo2392/mis-acordes/releases/download/v0.2.0/mis-acordes-win32-x64.zip",
  },
};
const forbidden = async (): Promise<UpdateStatus> => {
  throw new Error("No debe usar la red");
};
describe("consulta y descarga de actualizaciones", () => {
  it("aplica la preferencia nueva al terminar una consulta pendiente", async () => {
    let automatic = false;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const result = checkForUpdates(
      { offline: false, automatic: false },
      {
        check: async () => {
          await pending;
          return available;
        },
        download: async () => ({ ...available, phase: "ready" }),
      },
      () => ({ offline: false, automatic }),
    );
    automatic = true;
    finish();
    expect((await result)?.phase).toBe("ready");
  });
  it("no descarga si se activa Sin conexión durante la consulta", async () => {
    let offline = false;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const result = checkForUpdates(
      { offline: false, automatic: true },
      {
        check: async () => {
          await pending;
          return available;
        },
        download: forbidden,
      },
      () => ({ offline, automatic: true }),
    );
    offline = true;
    finish();
    expect((await result)?.phase).toBe("available");
  });
  it("ignora respuestas IPC anteriores al evento de descarga lista", () => {
    const ready: UpdateStatus = {
      ...available,
      sequence: 5,
      phase: "ready",
      downloaded_bytes: 3,
    };
    expect(
      acceptUpdateStatus(ready, {
        ...available,
        sequence: 2,
        phase: "checking",
      }).phase,
    ).toBe("ready");
    expect(
      acceptUpdateStatus(ready, { ...available, sequence: 6, phase: "error" })
        .phase,
    ).toBe("error");
  });
  it("no usa la red sin conexión", async () => {
    expect(
      await checkForUpdates(
        { offline: true, automatic: true },
        { check: forbidden, download: forbidden },
      ),
    ).toBeNull();
  });
  it("devuelve la descarga lista cuando la descarga automática está habilitada", async () => {
    const result = await checkForUpdates(
      { offline: false, automatic: true },
      {
        check: async () => available,
        download: async (automatic) => {
          if (!automatic)
            throw new Error("Falta aplicar la preferencia en el backend");
          return { ...available, phase: "ready", downloaded_bytes: 3 };
        },
      },
    );
    expect(result?.phase).toBe("ready");
    expect(result?.downloaded_bytes).toBe(3);
  });
  it("solo anuncia la versión si se desactiva la descarga automática", async () => {
    const result = await checkForUpdates(
      { offline: false, automatic: false },
      { check: async () => available, download: forbidden },
    );
    expect(result?.phase).toBe("available");
  });
  it.each(["idle", "checking", "downloading", "ready", "error"] as const)(
    "no inicia otra descarga en el estado %s",
    async (phase) => {
      const transport: UpdateTransport = {
        check: async () => ({ ...available, phase }),
        download: forbidden,
      };
      expect(
        (await checkForUpdates({ offline: false, automatic: true }, transport))
          ?.phase,
      ).toBe(phase);
    },
  );
});
