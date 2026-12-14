import { Button, Heading, PageHeader, Stack, Text } from "@primer/react"
import type { Ref } from "react"

import { HubAlert } from "@components/hub-alert"
import { GithubAppSetupHeader } from "@features/github-app-setup-header"
import { GithubAppSetupPage } from "@features/github-app-setup-page"
import { HubAdministrationWorkspace } from "@features/hub-administration-workspace"

import type { FreshAuthorizationPageData } from "./types"
import "@features/hub-administration-page/styles.css"

export function FreshAuthorizationPage({
  data,
  error,
  continuationFormRef,
}: {
  data: FreshAuthorizationPageData
  error?: string | null
  continuationFormRef?: Ref<HTMLFormElement>
}) {
  const actions = (
    <Stack direction="vertical" gap="normal">
      <form action={data.submitPath} method="post" ref={continuationFormRef}>
        {data.continuation && (
          <>
            <input
              type="hidden"
              name="authorization_continuation_id"
              value={data.continuation.id}
            />
            <input type="hidden" name="_method" value={data.continuation.method} />
          </>
        )}
        <Button type="submit" variant="primary" disabled={data.canContinue === false} block>
          {data.submitLabel}
        </Button>
      </form>

      {data.cancelPath && (
        <form action={data.cancelPath} method="post">
          <input type="hidden" name="_method" value="delete" />
          {data.continuation ? (
            <input
              type="hidden"
              name="authorization_continuation_id"
              value={data.continuation.id}
            />
          ) : null}
          <Button type="submit" variant="invisible" block>
            {data.cancelLabel}
          </Button>
        </form>
      )}
    </Stack>
  )
  return data.administrationWorkspace ? (
    <HubAdministrationWorkspace data={data.administrationWorkspace}>
      <section className="hub-administration-page">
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
        {error ? <HubAlert variant="critical" title={error} /> : null}
        {data.roleChange ? (
          <section aria-label="Confirmed administrator role change">
            <Heading as="h2" variant="small">
              {data.roleChange.operationLabel}
            </Heading>
            <ul>
              {data.roleChange.targets.map((target) => (
                <li key={target.membershipId}>
                  <strong>{target.name ?? target.login ?? "Profile unavailable"}</strong>
                  <Text as="p">
                    {target.login ? `@${target.login}` : "Login unavailable"} ·{" "}
                    {target.providerLabel} · Membership {target.membershipId}
                  </Text>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {actions}
      </section>
    </HubAdministrationWorkspace>
  ) : (
    <GithubAppSetupPage>
      <GithubAppSetupHeader data={data} />
      {error ? <HubAlert variant="critical" title={error} /> : null}
      {actions}
    </GithubAppSetupPage>
  )
}
