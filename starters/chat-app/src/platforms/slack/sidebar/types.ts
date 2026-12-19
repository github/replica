import type { SceneChrome } from "@data/scenes/model"

export interface SidebarProps {
  workspace: string
  sections: SceneChrome["sidebar"]
}
