import { Button, FormControl, TextInput } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { GithubAppSetupHeader } from "@features/github-app-setup-header"
import { GithubAppSetupPage } from "@features/github-app-setup-page"
import { useNativeRequired } from "@hooks/use-native-required"

import type { HubAdminEnrollmentPageData } from "./types"
import "./styles.css"

/** Requires the deployment bootstrap secret before starting a provider identity check. */
export function HubAdminEnrollmentPage({ data }: { data: HubAdminEnrollmentPageData }) {
  const providerActions = data.providerActions
  const requiredInputRef = useNativeRequired<HTMLInputElement>(true)
  return (
    <GithubAppSetupPage>
      <GithubAppSetupHeader data={data} />
      {data.alert ? <HubAlert title={data.alert} variant="warning" /> : null}
      <form
        action={providerActions ? undefined : data.submitPath}
        method="post"
        className="administrator-enrollment__form"
      >
        <FormControl required>
          <FormControl.Label>{data.secretLabel}</FormControl.Label>
          <TextInput
            ref={requiredInputRef}
            name="bootstrap_secret"
            type="password"
            autoComplete="current-password"
            block
          />
        </FormControl>
        {providerActions ? (
          providerActions.map((action) => (
            <Button
              type="submit"
              variant="primary"
              block
              disabled={data.canContinue === false}
              formAction={action.path}
              key={action.provider}
            >
              {action.label}
            </Button>
          ))
        ) : (
          <Button type="submit" variant="primary" disabled={data.canContinue === false} block>
            {data.submitLabel}
          </Button>
        )}
      </form>
    </GithubAppSetupPage>
  )
}
