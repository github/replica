import { Heading, Text } from "@primer/react-brand"

import { HubEmptyState } from "@components/hub-empty-state"
import { HubSwitch } from "@components/hub-switch"
import { HubAdministrationPage } from "@features/hub-administration-page"

import type { PrototypePublishingPageData } from "./types"
import "./styles.css"

/** Lists each connected repository with its own switch for publishing new Builds. */
export function PrototypePublishingPage({
  data,
  busy = false,
  onToggle,
}: {
  data: PrototypePublishingPageData
  busy?: boolean
  onToggle: (repositoryId: string, enabled: boolean) => void
}) {
  return (
    <HubAdministrationPage data={data}>
      {data.state === "access-denied" ? (
        <Text as="p">{data.emptyLabel}</Text>
      ) : data.state === "unavailable" || data.repositories.length === 0 ? (
        <HubEmptyState heading={data.emptyHeading} description={data.emptyLabel} />
      ) : (
        <ul className="prototype-publishing-page__list" aria-label={data.listLabel}>
          {data.repositories.map((repository) => {
            const statusId = `prototype-publishing-${repository.id}`
            return (
              <li key={repository.id} className="prototype-publishing-page__repository">
                <div className="prototype-publishing-page__details">
                  <Heading as="h2" size="6">
                    {repository.nameWithOwner}
                  </Heading>
                  <Text as="p" size="200" variant="muted" id={statusId}>
                    {repository.statusLabel}
                  </Text>
                </div>
                <HubSwitch
                  checked={repository.enabled}
                  disabled={busy}
                  aria-label={repository.switchLabel}
                  aria-describedby={statusId}
                  onChange={(enabled) => onToggle(repository.id, enabled)}
                />
              </li>
            )
          })}
        </ul>
      )}
    </HubAdministrationPage>
  )
}
