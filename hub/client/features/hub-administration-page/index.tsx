import type { ReactNode } from "react"

import { Button, LinkButton, PageHeader, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"
import { SettingsHeading } from "@components/settings-heading"
import { HubAdministrationWorkspace } from "@features/hub-administration-workspace"
import { HubWorkspace } from "@features/hub-workspace"

import type { HubAdministrationPageData } from "./types"
import "./styles.css"

/** Keeps deployment controls separate from repository navigation and permissions. */
export function HubAdministrationPage({
  data,
  children,
}: {
  data: HubAdministrationPageData
  children: ReactNode
}) {
  const content = (
    <section className="hub-administration-page">
      {data.settingsHeading ? (
        <SettingsHeading title={data.heading} description={data.description} />
      ) : (
        <PageHeader>
          <PageHeader.TitleArea>
            <PageHeader.Title as="h1">{data.heading}</PageHeader.Title>
          </PageHeader.TitleArea>
          <PageHeader.Description>
            <Text as="p" size="medium" className="primer-text-muted">
              {data.description}
            </Text>
          </PageHeader.Description>
        </PageHeader>
      )}

      {!data.signedOut && !data.administrationWorkspace && !data.authenticatedWorkspace ? (
        <nav className="hub-administration-page__actions" aria-label={data.heading}>
          <LinkButton href={data.repositoriesPath} variant="default">
            {data.repositoriesLabel}
          </LinkButton>
          <form action={data.signOutPath} method="post">
            <input type="hidden" name="_method" value="delete" />

            <Button type="submit" variant="default">
              {data.signOutLabel}
            </Button>
          </form>
        </nav>
      ) : null}

      {data.alert ? <HubAlert variant="critical" title={data.alert} /> : null}
      {data.notice ? <HubToast title={data.notice} /> : null}

      {children}
    </section>
  )
  return data.administrationWorkspace && !data.signedOut ? (
    <HubAdministrationWorkspace data={data.administrationWorkspace}>
      {content}
    </HubAdministrationWorkspace>
  ) : data.authenticatedWorkspace && !data.signedOut ? (
    <HubWorkspace data={data.authenticatedWorkspace}>{content}</HubWorkspace>
  ) : (
    <main>{content}</main>
  )
}
