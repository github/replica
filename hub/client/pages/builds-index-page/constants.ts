import type { BuildState } from "@components/build-state-label/types"

export const badgeVariants: Partial<Record<BuildState, "success" | "danger" | "attention">> = {
  successful: "success",
  failed: "danger",
  running: "attention",
}
