import type { EnsembleSeatId } from "@utils/ensemble-session/types"

export interface EnsembleSessionStep {
  /** The seat that acts in this step, or null for the person reviewing. */
  seat: EnsembleSeatId | null
  title: string
  description: string
}

/** How a session runs, in order. Each line describes enforced behavior, not aspiration. */
export const ensembleSessionSteps: EnsembleSessionStep[] = [
  {
    seat: "product",
    title: "Product frames the brief",
    description: "It sets the goal and what success looks like. It never edits the prototype.",
  },
  {
    seat: "forge",
    title: "Forge builds a baseline",
    description: "A working first version that every later proposal starts from.",
  },
  {
    seat: "loom",
    title: "Loom proposes presentation changes",
    description:
      "Layout, hierarchy, and spacing only. An edit outside that scope gets one correction, then it is rejected.",
  },
  {
    seat: "echo",
    title: "Echo proposes content changes",
    description:
      "Wording, labels, and messages only. The same scope check and single correction apply.",
  },
  {
    seat: null,
    title: "You decide",
    description:
      "Accept or reject each proposal, then approve one exact version. Only a person can approve.",
  },
]
