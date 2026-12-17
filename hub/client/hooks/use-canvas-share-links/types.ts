import type {
  CanvasShareLink,
  CanvasShareLinkPage,
} from "../../../server/routes/api/canvas/contracts"

import type { HubPrototype } from "@utils/prototype-canvas/types"

export type ShareLink = CanvasShareLink

export type ShareContext = {
  target: string
  hubOrigin: string
  repository: string
  branch: string
  prototype: HubPrototype
  controlSettingsIncluded?: boolean
  controlSettingsError?: string
  fullScreenPreview?: boolean
  fullScreenPreviewError?: string
  shareableBuilds?: number[]
}

export type SharePage = Omit<CanvasShareLinkPage, "publicShareOrigin">

export type ShareRevocation = { status: "revoked" | "revoking" }

export type SharingState = {
  open: boolean
  context: ShareContext | null
  links: ShareLink[]
  loading: boolean
  busy: boolean
  stale: boolean
  error: string
  notice: string
  created: ShareLink | null
  authorization?: { url: string; expiresAt: string }
  sharingDisabled?: boolean
}
