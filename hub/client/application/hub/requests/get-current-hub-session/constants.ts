import { z } from "zod"

export const signedOutSchema = z.object({ authenticated: z.literal(false) })
