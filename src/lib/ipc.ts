import { invoke, convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UpdateStatus } from "./updates";
import type {
  Bootstrap,
  SongDocument,
  Settings,
  Progress,
  Edits,
  PracticeSettings,
  TempoEstimate,
  StemName,
  StemTrack,
  TabContent,
} from "./types";
export const api = {
  checkUpdates: () => invoke<UpdateStatus>("check_app_updates"),
  downloadUpdate: (automatic = false) => invoke<UpdateStatus>("download_app_update", { automatic }),
  updateStatus: () => invoke<UpdateStatus>("get_update_status"),
  updateProgress: (callback: (status: UpdateStatus) => void) => listen<UpdateStatus>("update-status", (event) => callback(event.payload)),
  openUpdateFolder: () => invoke<void>("open_update_folder"),
  generateTablature: (
    id: string,
    expectedRevision: number,
    startMs?: number,
    endMs?: number,
  ) =>
    invoke<Progress>("generate_tablature", {
      id,
      expectedRevision,
      startMs: startMs ?? null,
      endMs: endMs ?? null,
    }),
  saveTablature: (id: string, expectedRevision: number, content: TabContent) =>
    invoke<SongDocument>("save_tablature", { id, expectedRevision, content }),
  tablatureAudio: async (id: string) =>
    convertFileSrc(await invoke<string>("get_tablature_audio", { id })),
  exportTablature: (id: string, format: string, destination: string) =>
    invoke<void>("export_tablature", { id, format, destination }),
  bootstrap: () => invoke<Bootstrap>("get_bootstrap"),
  importFile: (path: string) => invoke<SongDocument>("import_file", { path }),
  importYoutube: (url: string) =>
    invoke<SongDocument>("import_youtube", { url }),
  song: (id: string) => invoke<SongDocument>("get_song", { id }),
  deleteSong: (id: string, expectedRevision: number) =>
    invoke<string | null>("delete_song", { id, expectedRevision }),
  analyze: (id: string, withLyrics: boolean) =>
    invoke<Progress>("start_analysis", { id, withLyrics }),
  cancel: (jobId: string) => invoke<void>("cancel_analysis", { jobId }),
  save: (id: string, expectedRevision: number, edits: Edits) =>
    invoke<SongDocument>("save_edits", { id, expectedRevision, edits }),
  practice: (
    id: string,
    expectedRevision: number,
    settings: PracticeSettings,
  ) =>
    invoke<SongDocument>("save_practice", { id, expectedRevision, settings }),
  estimateTempo: (id: string) =>
    invoke<TempoEstimate>("estimate_tempo", { id }),
  prepareStems: (id: string) => invoke<Progress>("prepare_stems", { id }),
  stemTracks: async (id: string): Promise<StemTrack[]> =>
    (
      await invoke<{ name: StemName; path: string }[]>("get_stem_tracks", {
        id,
      })
    ).map((track) => ({ name: track.name, src: convertFileSrc(track.path) })),
  settings: (settings: Settings) =>
    invoke<Settings>("save_settings", { settings }),
  model: (path: string) => invoke<Settings>("import_model", { path }),
  audio: async (id: string) => {
    const path = await invoke<string | null>("get_audio_path", { id });
    return path ? convertFileSrc(path) : null;
  },
  export: (id: string, format: string, destination: string, instrument: "guitar" | "piano" = "guitar") =>
    invoke<void>("export_song", { id, format, destination, piano: instrument === "piano" }),
  revisions: (id: string) => invoke<number[]>("get_revisions", { id }),
  revision: (id: string, revision: number) =>
    invoke<SongDocument>("get_revision", { id, revision }),
  progress: (callback: (p: Progress) => void) =>
    listen<Progress>("analysis-progress", (e) => callback(e.payload)),
  closeRequested: (callback: () => void) => listen("close-requested", callback),
  registerCloseGuard: () => invoke<void>("register_close_guard"),
  answerCloseRequest: (allow: boolean) =>
    invoke<void>("answer_close_request", { allow }),
};
export { isTauri };
