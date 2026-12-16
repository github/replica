import type { PropsWithChildren, ReactNode, RefObject } from "react"

export interface PrototypePreviewCopy {
  previewUrlLabel: string
  copyPreviewUrlLabel: string
  copiedPreviewUrlLabel: string
  copyPreviewUrlErrorLabel: string
  openInNewTabLabel: string
}

export type PrototypePreviewProps = PropsWithChildren<{
  address: string
  externalAddress?: string
  openAddress?: string
  copy: Omit<PrototypePreviewCopy, "openInNewTabLabel"> & { openInNewTabLabel?: string }
  iframeRef: RefObject<HTMLIFrameElement | null>
  previewUrl: string
  frameTitle: string
  previewTheme: "light" | "dark"
  modalOpen?: boolean
  focusOnPointerEnter?: boolean
  onLoad?: () => void
  ready?: boolean
  fallback?: ReactNode
  minimized?: boolean
  minimize?: { label: string; onClick: () => void }
  controlsIdentity?: string
  controlsToolbar?: HTMLElement | null
  minimizedControlsToolbar?: HTMLElement | null
}>
