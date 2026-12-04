export interface UpdateRelease {
  version: string;
  asset_name: string;
  size: number;
  sha256: string;
  url: string;
}
export interface UpdateStatus {
  sequence: number;
  current_version: string;
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "error";
  release: UpdateRelease | null;
  downloaded_bytes: number;
  error: string | null;
}

export function acceptUpdateStatus(
  current: UpdateStatus | null,
  next: UpdateStatus,
): UpdateStatus {
  return current && current.sequence > next.sequence ? current : next;
}
export interface UpdateTransport {
  check: () => Promise<UpdateStatus>;
  download: (automatic: boolean) => Promise<UpdateStatus>;
}
export async function checkForUpdates(
  policy: { offline: boolean; automatic: boolean },
  transport: UpdateTransport,
  currentPolicy: () => { offline: boolean; automatic: boolean } = () => policy,
): Promise<UpdateStatus | null> {
  if (policy.offline) return null;
  const status = await transport.check();
  const latest = currentPolicy();
  if (status.phase === "available" && !latest.offline && latest.automatic)
    return transport.download(true);
  return status;
}
