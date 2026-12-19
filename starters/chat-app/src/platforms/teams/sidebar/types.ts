import type { SceneChrome } from "@data/scenes/model"

export interface SidebarProps {
  sections: SceneChrome["sidebar"]
  /** A channel scene lists teams and channels. A direct scene lists chats. */
  conversationKind: SceneChrome["conversation"]["kind"]
}
