import type { SurfaceFor } from "@platforms/types"

import { AppRail } from "./app-rail"
import { Composer } from "./composer"
import { ConversationHeader } from "./conversation-header"
import { Dialog } from "./dialog"
import { Icon } from "./icons"
import { Message } from "./message"
import { Sidebar } from "./sidebar"
import styles from "./styles.module.css"
import { Toast } from "./toast"

/** A neutral Microsoft Teams layout: app bar, channel or chat list, conversation, and dialog. */
export default function TeamsSurface({
  scene,
  overlayId,
  toast,
  onAction,
  onCloseOverlay,
}: SurfaceFor<"teams">) {
  const { chrome } = scene
  const colorScheme = chrome.colorScheme ?? "light"
  const conversationKind = chrome.conversation.kind
  const dialog = overlayId ? scene.overlays?.[overlayId] : undefined

  return (
    <div className={styles.surface} data-scheme={colorScheme}>
      <h1 className={styles.visuallyHidden}>{scene.title}</h1>
      <div className={styles.shell} inert={dialog ? true : undefined}>
        <header className={styles.titlebar}>
          <span className={styles.workspace}>{chrome.workspace}</span>
          <div className={styles.search}>
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search" aria-label="Search" disabled />
          </div>
          <span className={styles.me}>
            <Icon name="person" size={18} />
          </span>
        </header>
        <AppRail active={conversationKind === "channel" ? "teams" : "chat"} />
        <Sidebar sections={chrome.sidebar} conversationKind={conversationKind} />
        <main className={styles.conversation}>
          <ConversationHeader conversation={chrome.conversation} />
          <div className={styles.feed}>
            <ul className={styles.messages} aria-label="Messages">
              {scene.messages.map((message) => (
                <Message
                  key={message.id}
                  message={message}
                  conversationKind={conversationKind}
                  colorScheme={colorScheme}
                  onAction={onAction}
                />
              ))}
            </ul>
          </div>
          <Composer conversationKind={conversationKind} />
        </main>
      </div>
      {dialog && (
        <Dialog
          key={overlayId}
          dialog={dialog}
          colorScheme={colorScheme}
          onAction={onAction}
          onClose={onCloseOverlay}
        />
      )}
      <Toast message={toast} />
    </div>
  )
}
