import { Button, Checkbox, FormControl, Heading, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubAdministrationPage } from "@features/hub-administration-page"

import type { SharingSettingsPageData } from "./types"
import "./styles.css"

/** Keeps the consequence and explicit confirmation beside the deployment control. */
export function SharingSettingsPage({
  data,
  busy = false,
}: {
  data: SharingSettingsPageData
  busy?: boolean
}) {
  return (
    <HubAdministrationPage data={data}>
      {data.accessDenied ? (
        <Text as="p">{data.emptyLabel}</Text>
      ) : (
        <section className="sharing-settings-page__control">
          <Heading as="h2" variant="small">
            {data.statusLabel}
          </Heading>
          {data.deploymentLabel ? (
            <Text as="p">{data.deploymentLabel}</Text>
          ) : (
            <>
              {data.operation === "enable" ? <Text as="p">{data.emptyLabel}</Text> : null}
              <HubAlert title={data.consequence} variant="warning" />
              <Text as="p">{data.verification}</Text>
              <SettingForm
                key={data.operation}
                data={data}
                operation={data.operation}
                confirmLabel={data.confirmLabel}
                submitLabel={data.submitLabel}
                busy={busy}
              />
            </>
          )}
        </section>
      )}
      {!data.accessDenied && data.passwordRequirement ? (
        <section className="sharing-settings-page__control">
          <Heading as="h2" variant="small">
            {data.passwordRequirement.heading}
          </Heading>
          <Text as="p">
            <strong>{data.passwordRequirement.statusLabel}</strong>{" "}
            {data.passwordRequirement.description}
          </Text>
          <HubAlert title={data.passwordRequirement.consequence} variant="warning" />
          <SettingForm
            key={data.passwordRequirement.operation}
            data={data}
            operation={data.passwordRequirement.operation}
            confirmLabel={data.passwordRequirement.confirmLabel}
            submitLabel={data.passwordRequirement.submitLabel}
            busy={busy}
          />
        </section>
      ) : null}
    </HubAdministrationPage>
  )
}

/** One confirmed deployment-wide change, submitted with the browser's CSRF proof. */
function SettingForm({
  data,
  operation,
  confirmLabel,
  submitLabel,
  busy,
}: {
  data: { submitPath: string }
  operation: string
  confirmLabel: string
  submitLabel: string
  busy: boolean
}) {
  return (
    <form
      action={data.submitPath}
      method="post"
      className="sharing-settings-page__form"
      aria-busy={busy}
    >
      <input type="hidden" name="_method" value="patch" />
      <input type="hidden" name="operation" value={operation} />

      <FormControl className="sharing-settings-page__confirmation" disabled={busy} required>
        <Checkbox name="confirmed" value="1" />
        <FormControl.Label requiredIndicator={false}>{confirmLabel}</FormControl.Label>
      </FormControl>
      <Button type="submit" variant="primary" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
  )
}
