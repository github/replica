import { Button, Stack } from "@primer/react-brand/esm"
import type { Ref } from "react"

import { HubContentPageHeader } from "@components/hub-content-page-header"
import { GithubAppSetupHeader } from "@features/github-app-setup-header"
import { GithubAppSetupPage } from "@features/github-app-setup-page"
import { HubAdministrationWorkspace } from "@features/hub-administration-workspace"
import { HubWorkspace } from "@features/hub-workspace"

import type { FreshAuthorizationPageData } from "./types"
import "@features/hub-administration-page/styles.css"

export function FreshAuthorizationPage({
  data,
  continuationFormRef,
}: {
  data: FreshAuthorizationPageData
  continuationFormRef?: Ref<HTMLFormElement>
}) {
  const actions = (
    <Stack direction="vertical" gap="normal">
      <form action={data.submitPath} method="post" ref={continuationFormRef}>
        <input type="hidden" name="authenticity_token" value={data.authenticityToken} />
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
        <Button type="submit" variant="primary" block>
          {data.submitLabel}
        </Button>
      </form>

      {data.cancelPath && (
        <form action={data.cancelPath} method="post">
          <input type="hidden" name="authenticity_token" value={data.authenticityToken} />
          <input type="hidden" name="_method" value="delete" />
          <Button type="submit" variant="subtle" block>
            {data.cancelLabel}
          </Button>
        </form>
      )}
    </Stack>
  )
  const content = (
    <section className="hub-administration-page">
      <HubContentPageHeader headingAs="h1" title={data.heading} description={data.description} />
      {actions}
    </section>
  )

  if (data.administrationWorkspace) {
    return (
      <HubAdministrationWorkspace data={data.administrationWorkspace}>
        {content}
      </HubAdministrationWorkspace>
    )
  }
  if (data.authenticatedWorkspace) {
    return <HubWorkspace data={data.authenticatedWorkspace}>{content}</HubWorkspace>
  }
  return (
    <GithubAppSetupPage>
      <GithubAppSetupHeader data={data} />
      {actions}
    </GithubAppSetupPage>
  )
}
