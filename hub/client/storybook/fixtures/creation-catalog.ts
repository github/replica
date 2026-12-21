import type { CanvasTemplateCatalog } from "../../../server/routes/api/canvas/contracts"

export const creationCatalog: CanvasTemplateCatalog = {
  templates: [{ id: "default", name: "Default", route: "/" }],
  copy: {
    heading: "What should we create?",
    descriptionPlaceholder: "Describe the prototype you want to create…",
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
    outcomePlaceholder: "Describe what would make this prototype useful.",
    closeDetails: "Close details",
    saveDetails: "Save details",
    submitLabel: "Create prototype",
  },
}
