import type { HubStatus } from "@utils/prototype-canvas/types"

export type Props = {
  token: string
  prototypeUrl: string
  previewUrl?: string
  address: string
  status: HubStatus | null
}
