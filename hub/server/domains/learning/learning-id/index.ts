import { z } from "zod"

// A learning ID is both a URL segment and a positional CLI argument, never an option.
export const learningIdSchema = z
  .string()
  .regex(/^[a-z0-9._~][a-z0-9._~-]*$/i)
  .refine((value) => value !== "." && value !== "..")
