import { z } from "zod"

export const catalogSchema = z.object({
  templates: z.array(z.object({ id: z.string(), name: z.string(), route: z.string() })),
  promptInstructions: z.string(),
  templatePageInstructions: z.string(),
  templateLandingPageInstructions: z.string(),
  copy: z.object({
    heading: z.string(),
    descriptionPlaceholder: z.string(),
    templateLabel: z.string(),
    previewUnavailable: z.string(),
    addDetails: z.string(),
    editDetails: z.string(),
    detailsHeading: z.string(),
    detailsDescription: z.string(),
    changeLabel: z.string(),
    changePlaceholder: z.string(),
    audienceLabel: z.string(),
    audiencePlaceholder: z.string(),
    outcomeLabel: z.string(),
    outcomePlaceholder: z.string(),
    closeDetails: z.string(),
    saveDetails: z.string(),
    submitLabel: z.string(),
  }),
})
