import { z } from "zod"

export const bodySchema = z.object({ enabled: z.boolean() }).strict()
export const deniedMessage = "Only Hub administrators can change prototype publishing."
