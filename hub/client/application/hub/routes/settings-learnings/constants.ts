import { z } from "zod"

import { apiErrorSchema } from "@application/hub/contracts"

export const missingLearningSchema = apiErrorSchema.extend({
  code: z.enum(["not_found", "memory_not_found"]),
})
