import type { z } from "zod"

import type { flowNotesSchema } from "./constants.ts"

export type FlowNotes = z.infer<typeof flowNotesSchema>
