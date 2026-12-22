import { z } from "zod"

export const sha = z.string().regex(/^[0-9a-f]{40,64}$/)

/** Agent-written notes for each recorded journey; see processes/record-hub-flow-evidence.md. */
export const flowNotesSchema = z.record(
  z.string(),
  z.strictObject({
    why: z.string().trim().min(1),
    changes: z.array(
      z.strictObject({ checkpoint: z.string().min(1), text: z.string().trim().min(1) }),
    ),
    notShown: z.array(z.string().trim().min(1)).optional(),
    watch: z.string().trim().min(1).optional(),
  }),
)

export const baseDirectory = "_base"
export const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
