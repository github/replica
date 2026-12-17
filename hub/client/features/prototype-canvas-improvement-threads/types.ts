import type { RefObject } from "react"

export type ImprovementThread = {
  id: number
  revision: number
  author: string
  avatarUrl?: string | null
  body: string
  target: string
  path: string
  status: "open" | "sent" | "ready" | "blocked" | "resolved"
  originalPending: boolean
  retryStatus?: "sent" | "blocked"
  messages: {
    id: string
    role: "author" | "copilot"
    author?: string
    avatarUrl?: string | null
    body: string
    pending?: boolean
    status?: "open" | "sent" | "ready" | "blocked"
  }[]
  point?: { x: number | string; y: number | string }
}

export type ImprovementThreadsProps = {
  threads: ImprovementThread[]
  identity: string
  open: boolean
  active?: boolean
  controls?: boolean
  busy?: boolean
  error?: string
  routeError?: string
  returnFocusRef?: RefObject<HTMLElement | null>
  closeRef?: RefObject<(() => void) | null>
  onOpen: () => void
  onClose: () => void
  onSelect?: (id: number) => void
  onLeave?: () => void
  onInteractionChange?: (blocked: boolean) => void
  onFollowUp: (thread: ImprovementThread, body: string) => Promise<boolean>
  onResolve: (thread: ImprovementThread) => Promise<boolean>
  onDelete: (thread: ImprovementThread) => Promise<boolean>
  onDeleteSelected?: (threads: ImprovementThread[]) => Promise<boolean>
  onRetrySelected?: (threads: ImprovementThread[]) => Promise<boolean>
  interruptedCount?: number
  onResume?: () => Promise<boolean>
  onFixSelected?: (threads: ImprovementThread[]) => Promise<boolean>
  onFix: () => Promise<boolean>
  onRetry?: (thread: ImprovementThread) => Promise<boolean>
}
