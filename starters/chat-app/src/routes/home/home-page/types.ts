import type { ReactNode } from "react"

import type { Platform } from "@data/scenes/model"

export interface HomeScene {
  id: string
  title: string
  description?: string
  link: ReactNode
}

export interface HomePageProps {
  groups: { platform: Platform; label: string; scenes: HomeScene[] }[]
}
