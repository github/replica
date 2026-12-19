import "@fontsource/lato/latin-400.css"
import "@fontsource/lato/latin-400-italic.css"
import "@fontsource/lato/latin-700.css"
import "@fontsource/lato/latin-700-italic.css"
import "@fontsource/lato/latin-900.css"
import "./tokens.css"

import type { SurfaceFor } from "../types"
import { Composer } from "./composer"
import { ConversationHeader } from "./conversation-header"
import { MessageList } from "./message-list"
import { Modal } from "./modal"
import { Sidebar } from "./sidebar"
import styles from "./styles.module.css"
import { Toast } from "./toast"
import { TopBar } from "./top-bar"
import visually from "./visually-hidden.module.css"
import { WorkspaceRail } from "./workspace-rail"

/**
 * A neutral Slack-style workspace. It draws the shell from `scene.chrome` and renders the
 * scene's Block Kit payloads with `@nkootstra/block-kit`. Colors, spacing and type come from
 * `tokens.css`, so restyling the shell never touches scene data.
 */
export default function SlackSurface({
  scene,
  overlayId,
  toast,
  onAction,
  onCloseOverlay,
}: SurfaceFor<"slack">) {
  const { chrome } = scene
  const colorScheme = chrome.colorScheme ?? "light"
  const modalView = overlayId ? scene.overlays?.[overlayId] : undefined

  return (
    <div className={styles.root} data-slack-scheme={colorScheme}>
      <TopBar workspace={chrome.workspace} />
      <div className={styles.body}>
        <WorkspaceRail workspace={chrome.workspace} />
        <div className={styles.panel}>
          <Sidebar sections={chrome.sidebar} workspace={chrome.workspace} />
          <main className={styles.main}>
            <h1 className={visually.hidden}>{scene.title}</h1>
            <ConversationHeader conversation={chrome.conversation} />
            <MessageList colorScheme={colorScheme} messages={scene.messages} onAction={onAction} />
            <Composer conversation={chrome.conversation} />
          </main>
        </div>
      </div>
      {modalView && (
        <Modal
          colorScheme={colorScheme}
          key={overlayId}
          onAction={onAction}
          onClose={onCloseOverlay}
          view={modalView}
        />
      )}
      <Toast message={toast} />
    </div>
  )
}
