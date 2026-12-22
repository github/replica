import { z } from "zod"

import type { CanvasTemplateCatalog } from "../../contracts.ts"

export const querySchema = z.strictObject({
  repository_github_id: z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .optional(),
})

export const catalog = {
  copy: {
    heading: "What should we create?",
    descriptionPlaceholder: "Describe the prototype you want to create...",
    templateLabel: "Template",
    previewUnavailable: "Preview unavailable",
    addDetails: "Add details",
    editDetails: "Edit details",
    detailsHeading: "Add details (optional)",
    detailsDescription: "Include requirements, important states, constraints, or example content.",
    changeLabel: "What should change from today?",
    changePlaceholder: "What is difficult now, and what should become easier?",
    audienceLabel: "Who is this for?",
    audiencePlaceholder: "Describe who will use this and what they need.",
    outcomeLabel: "What should someone be able to do?",
    outcomePlaceholder: "Describe what would make this prototype useful or worth discussing.",
    closeDetails: "Close details",
    saveDetails: "Save details",
    submitLabel: "Create prototype",
  },
} satisfies Omit<CanvasTemplateCatalog, "templates">
