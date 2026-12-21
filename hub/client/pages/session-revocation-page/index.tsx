import { Button, Checkbox, FormControl, LinkButton, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubAdministrationPage } from "@features/hub-administration-page"

import type { SessionRevocationPageData } from "./types"
import "./styles.css"

/** Requires deliberate confirmation and keeps the signed-out result on this page. */
export function SessionRevocationPage({ data }: { data: SessionRevocationPageData }) {
  return (
    <HubAdministrationPage data={data}>
      <Text as="p">{data.scope}</Text>

      {data.signedOut ? (
        <LinkButton href={data.signInPath} variant="primary">
          {data.signInLabel}
        </LinkButton>
      ) : null}

      {data.canRevoke ? (
        <div className="session-revocation-page__confirmation">
          {data.ownSession ? <HubAlert variant="warning" title={data.ownSession} /> : null}
          {data.counts ? <Text as="p">{data.counts}</Text> : null}
          {data.emptyLabel ? <Text as="p">{data.emptyLabel}</Text> : null}
          <Text as="p">{data.verification}</Text>

          <form action={data.submitPath} method="post" className="session-revocation-page__form">
            {data.authorizationId ? (
              <input type="hidden" name="authorizationId" value={data.authorizationId} />
            ) : null}
            {data.confirmLabel ? (
              <FormControl className="session-revocation-page__checkbox" required>
                <Checkbox name="confirmed" value="1" />
                <FormControl.Label requiredIndicator={false}>{data.confirmLabel}</FormControl.Label>
              </FormControl>
            ) : null}

            <div className="hub-administration-page__actions">
              <Button type="submit" name="cancelled" value="1" formNoValidate variant="default">
                {data.cancelLabel}
              </Button>
              <Button type="submit" variant="primary">
                {data.submitLabel}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </HubAdministrationPage>
  )
}
