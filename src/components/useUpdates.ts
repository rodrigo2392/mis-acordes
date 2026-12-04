import { useCallback, useEffect, useRef, useState } from "react";
import { api, isTauri } from "../lib/ipc";
import {
  acceptUpdateStatus,
  checkForUpdates,
  type UpdateStatus,
} from "../lib/updates";

export function useUpdates(
  offline: boolean,
  automatic: boolean,
  enabled: boolean,
  notify: (message: string, error?: boolean) => void,
) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const receive = useCallback(
    (next: UpdateStatus) =>
      setStatus((current) => acceptUpdateStatus(current, next)),
    [],
  );
  const policy = useRef({ offline, automatic });
  policy.current = { offline, automatic };
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let dispose: (() => void) | undefined;
    void api
      .updateProgress((next) => {
        if (alive) receive(next);
      })
      .then(async (stop) => {
        if (!alive) return stop();
        dispose = stop;
        const next = await api.updateStatus();
        if (alive) receive(next);
      })
      .catch((error) => {
        if (alive) notify(String(error), true);
      });
    return () => {
      alive = false;
      dispose?.();
    };
  }, [notify, receive]);

  const check = useCallback(
    async (manual = false) => {
      if (!enabled || !isTauri() || offline) return;
      if (manual) setDismissed(null);
      try {
        const next = await checkForUpdates(
          { offline, automatic },
          { check: api.checkUpdates, download: api.downloadUpdate },
          () => policy.current,
        );
        if (next) receive(next);
        if (manual && next?.phase === "idle")
          notify("Ya tienes la última versión disponible para tu equipo.");
        if (manual && next?.error) notify(next.error, true);
      } catch (error) {
        if (manual) notify(String(error), true);
      }
    },
    [enabled, offline, automatic, notify, receive],
  );

  useEffect(() => {
    if (!enabled || offline || !isTauri()) return;
    void check();
    const timer = setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [check, enabled, offline]);

  const download = async () => {
    if (offline) return;
    setDismissed(null);
    try {
      receive(await api.downloadUpdate(false));
    } catch (error) {
      notify(String(error), true);
    }
  };
  const openFolder = async () => {
    try {
      await api.openUpdateFolder();
    } catch (error) {
      notify(String(error), true);
    }
  };
  return {
    status,
    check,
    download,
    openFolder,
    bannerVisible: !!status?.release && status.release.version !== dismissed,
    dismissBanner: () => setDismissed(status?.release?.version ?? null),
  };
}
export type UpdatesControl = ReturnType<typeof useUpdates>;
