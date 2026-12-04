import type { SongDocument } from "./types";
export function mergeSong(
  current: SongDocument,
  incoming: SongDocument,
): SongDocument {
  const content = incoming.revision >= current.revision ? incoming : current;
  const practice =
    (incoming.practice_revision ?? 0) > (current.practice_revision ?? 0) ||
    ((incoming.practice_revision ?? 0) === (current.practice_revision ?? 0) &&
      incoming.revision >= current.revision)
      ? incoming
      : current;
  return {
    ...content,
    practice: practice.practice,
    practice_revision: practice.practice_revision,
    ...((incoming.tablature_revision ?? 0) >
      (current.tablature_revision ?? 0) ||
    ((incoming.tablature_revision ?? 0) === (current.tablature_revision ?? 0) &&
      incoming.revision >= current.revision)
      ? {
          tablature: incoming.tablature,
          tablature_revision: incoming.tablature_revision,
        }
      : {
          tablature: current.tablature,
          tablature_revision: current.tablature_revision,
        }),
  };
}
