import type { HubAdministrationPageData } from "@features/hub-administration-page/types"

export interface PrototypePublishingRepository {
  id: string
  nameWithOwner: string
  enabled: boolean
  switchLabel: string
  statusLabel: string
}

export type PrototypePublishingPageData = HubAdministrationPageData &
  (
    | { state: "access-denied"; emptyLabel: string }
    | { state: "unavailable"; emptyHeading: string; emptyLabel: string }
    | {
        state: "ready"
        emptyHeading: string
        emptyLabel: string
        listLabel: string
        repositories: PrototypePublishingRepository[]
      }
  )
