interface NoteReply {
  id: string
  role: "author" | "copilot"
  body: string
}

export interface SubmittedNote {
  localId: string
  body?: string | null
  anchor?: unknown
  thread?: { messageOffset?: number; messages?: NoteReply[] } | null
}

const importLimit = 200

/**
 * The importer accepts at most 200 notes and 200 replies per thread. Keep each
 * reply's original position, but not the unverified author names from the agent.
 * The importer then attributes human messages to the authenticated session user.
 */
export function* pickAndPolishNoteBatches(
  notes: SubmittedNote[],
  invalid: (message: string) => Error,
) {
  // Two versions at one position could land in different chunks and create another
  // edit on every retry. Reject ambiguous submissions before the first import.
  const noteIds = new Set<string>()
  for (const { localId, body, thread } of notes) {
    if (noteIds.has(localId)) throw invalid("Pick & Polish notes must have different local IDs.")
    noteIds.add(localId)
    const replies = thread?.messages ?? []
    if (!Number.isSafeInteger((thread?.messageOffset ?? 0) + replies.length))
      throw invalid("A Pick & Polish thread exceeds the position limit.")
    const positions = new Set(body?.trim() ? ["request"] : [])
    for (const { id } of replies) {
      if (positions.has(id)) throw invalid("A Pick & Polish note repeats a message ID.")
      positions.add(id)
    }
  }

  let batch: SubmittedNote[] = []
  for (const { localId, body, anchor, thread } of notes) {
    const replies = thread?.messages ?? []
    for (let offset = 0; offset === 0 || offset < replies.length; offset += importLimit) {
      // Two slices of the same note must not share an import.
      if (batch.length === importLimit || offset > 0) {
        yield batch
        batch = []
      }
      batch.push({
        localId,
        body,
        anchor,
        ...(thread
          ? {
              thread: {
                messageOffset: (thread.messageOffset ?? 0) + offset,
                messages: replies.slice(offset, offset + importLimit).map(({ id, role, body }) => ({
                  id,
                  role,
                  body,
                })),
              },
            }
          : {}),
      })
    }
  }
  if (batch.length) yield batch
}
