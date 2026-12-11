import type { EnsembleChangeKind, EnsembleSeatContract, EnsembleSeatId } from "./types.ts"

export const ensembleChangeKinds: readonly EnsembleChangeKind[] = [
  "structure",
  "presentation",
  "content",
  "behavior",
]

/** Public seat contracts. Private prompts and methods stay with each seat's adapter. */
export const ensembleSeatContracts: Readonly<Record<EnsembleSeatId, EnsembleSeatContract>> = {
  product: {
    id: "product",
    version: "1",
    name: "Product",
    role: "product",
    responsibility: "Product strategy, requirements, and prioritization.",
    capabilities: ["frame_brief", "set_acceptance_criteria", "review_fit"],
    mutationScope: [],
    approvalPolicy: "human",
    correctionBudget: 0,
  },
  forge: {
    id: "forge",
    version: "1",
    name: "Forge",
    role: "engineering",
    responsibility: "Engineering and implementation: the working baseline and its behavior.",
    capabilities: ["create_baseline", "propose_change", "review_feasibility"],
    mutationScope: ["structure", "presentation", "content", "behavior"],
    approvalPolicy: "human",
    correctionBudget: 1,
  },
  loom: {
    id: "loom",
    version: "1",
    name: "Loom",
    role: "design",
    responsibility:
      "Experience design and creative direction: hierarchy, layout, and visual accessibility.",
    capabilities: ["propose_change", "review_presentation"],
    mutationScope: ["presentation"],
    approvalPolicy: "human",
    correctionBudget: 1,
  },
  echo: {
    id: "echo",
    version: "1",
    name: "Echo",
    role: "experience",
    responsibility: "Customer experience and feedback: language, clarity, and error messages.",
    capabilities: ["propose_change", "review_content"],
    mutationScope: ["content"],
    approvalPolicy: "human",
    correctionBudget: 1,
  },
}

export const ensembleSeatOrder: readonly EnsembleSeatId[] = ["product", "forge", "loom", "echo"]

/** Largest artifact document accepted, in UTF-8 bytes. */
export const ensembleDocumentByteLimit = 100_000

/** Attributes whose values are visible or announced copy rather than structure. */
export const ensembleContentAttributes: ReadonlySet<string> = new Set([
  "alt",
  "title",
  "placeholder",
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
])

export const ensemblePresentationAttributes: ReadonlySet<string> = new Set(["class", "style"])

/** Elements that could load another document or escape the sealed preview. */
export const ensembleForbiddenElements: ReadonlySet<string> = new Set([
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "base",
  "link",
  "portal",
])

/** Attributes that may hold a URL the preview would fetch or navigate to. */
export const ensembleUrlAttributes: ReadonlySet<string> = new Set([
  "src",
  "srcset",
  "href",
  "action",
  "formaction",
  "poster",
  "data",
  "background",
  "ping",
])
