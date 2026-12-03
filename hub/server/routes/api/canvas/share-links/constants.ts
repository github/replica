import { z } from "zod"

export const repositoryParameter = z.string().regex(/^[1-9]\d{0,15}$/)
export const prototypeParameter = z.coerce.number().int().positive().max(2_147_483_647)
export const shareParameter = z.uuid()
export const listQuery = z.strictObject({ cursor: z.string().min(1).max(4096).optional() })
export const createBody = z.strictObject({
  share_link: z.strictObject({
    build_number: z.number().int().positive().max(2_147_483_647),
    label: z.string(),
    expiration: z.enum(["one_day", "seven_days", "thirty_days"]),
    password: z.string().max(1024).optional(),
  }),
})
export const pageSize = 25
