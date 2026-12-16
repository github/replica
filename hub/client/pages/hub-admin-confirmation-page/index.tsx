import { Button, Checkbox, FormControl, LinkButton, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubAdministrationPage } from "@features/hub-administration-page"

import type { HubAdminConfirmationPageData } from "./types"
import "./styles.css"

/** Makes the target and consequence explicit before a CSRF-protected role change. */
export function HubAdminConfirmationPage({
  data,
  pending = false,
}: {
  data: HubAdminConfirmationPageData
  pending?: boolean
}) {
  return (
    <HubAdministrationPage data={data}>
      <section aria-label={data.target.login ?? data.target.membershipId}>
        <strong>{data.target.name ?? data.target.login ?? "Profile unavailable"}</strong>
        <Text as="p">{data.target.login ? `@${data.target.login}` : "Login unavailable"}</Text>
        <Text as="p">{data.target.identity}</Text>
        <Text as="p" size="small">
          Membership {data.target.membershipId}
        </Text>
      </section>

      <Text as="p">{data.verification}</Text>
      {data.blockedLabel ? <HubAlert variant="warning" title={data.blockedLabel} /> : null}

      <form action={data.submitPath} method="post" className="hub-admin-confirmation-page__form">
        {data.targetMembershipId ? null : (
          <>
            <input type="hidden" name="_method" value="patch" />
          </>
        )}
        <input type="hidden" name="operation" value={data.operation} />
        {data.targetMembershipId ? (
          <input type="hidden" name="targetMembershipIds" value={data.targetMembershipId} />
        ) : null}

        <FormControl
          className="hub-admin-confirmation-page__confirmation"
          disabled={!!data.blockedLabel || pending}
          required
        >
          <Checkbox name="confirmed" value="1" />
          <FormControl.Label requiredIndicator={false}>{data.confirmLabel}</FormControl.Label>
        </FormControl>

        <div className="hub-administration-page__actions">
          <LinkButton href={data.cancelPath} variant="default">
            {data.cancelLabel}
          </LinkButton>
          <Button type="submit" variant="primary" disabled={!!data.blockedLabel || pending}>
            {data.submitLabel}
          </Button>
        </div>
      </form>
    </HubAdministrationPage>
  )
}
