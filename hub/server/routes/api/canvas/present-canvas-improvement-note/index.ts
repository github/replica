import type { CanvasImprovementNote } from "../contracts.ts"

/** Presents a saved note; only its author, with write access, may change it. */
export function presentCanvasImprovementNote(
  note: {
    publicId: number
    localId: string
    revision: number
    status: string
    build: { number: number }
    body: string | null
    anchor: unknown
    thread: unknown
    deletedAt: Date | null
    createdAt: Date
    updatedAt: Date
    authorId: string
    authorLogin: string
    authorName: string | null
    author: { profile: { login: string; name: string | null } | null }
  },
  viewer: { userId: string; canWrite: boolean },
  avatars: ReadonlyMap<string, string>,
): CanvasImprovementNote {
  const editable = viewer.canWrite && note.authorId === viewer.userId && !note.deletedAt
  return {
    id: note.publicId,
    kind: "improvement_note",
    localId: note.localId,
    revision: note.revision,
    status: note.status as CanvasImprovementNote["status"],
    buildNumber: note.build.number,
    body: note.body,
    anchor: note.anchor,
    thread: note.deletedAt ? null : note.thread,
    deletedAt: note.deletedAt?.toISOString() ?? null,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    // The extension matches notes to its signed-in login, so a renamed author keeps their notes.
    author: {
      login: note.author.profile?.login ?? note.authorLogin,
      name: note.author.profile ? note.author.profile.name : note.authorName,
      avatarUrl: avatars.get(note.authorId) ?? null,
    },
    viewerCanEdit: editable,
    viewerCanDelete: editable,
  }
}
