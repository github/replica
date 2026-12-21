import { Button, FormControl, TextInput } from "@primer/react"
import { useState } from "react"
import type { SubmitEvent } from "react"

import { HubAlert } from "@components/hub-alert"
import { useNativeRequired } from "@hooks/use-native-required"

type Props = {
  error: string | null
  pending: boolean
  onSubmit: (secret: string) => void
}

/** Asks for the host bootstrap secret before setup status is disclosed. */
export function GithubAppBootstrapForm({ error, pending, onSubmit }: Props) {
  const [secret, setSecret] = useState("")
  const requiredInputRef = useNativeRequired<HTMLInputElement>(true)

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (secret) onSubmit(secret)
  }

  return (
    <form className="setup__form" onSubmit={submit}>
      {error ? (
        <HubAlert variant="critical" title="Setup is still locked" description={error} />
      ) : null}
      <FormControl required>
        <FormControl.Label>Bootstrap secret</FormControl.Label>
        <TextInput
          ref={requiredInputRef}
          type="password"
          autoComplete="current-password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          block
        />
        <FormControl.Caption>
          Use the HUB_BOOTSTRAP_SECRET value from this Hub&apos;s host configuration.
        </FormControl.Caption>
      </FormControl>
      <Button type="submit" variant="primary" disabled={pending || !secret} block>
        {pending ? "Checking…" : "Continue"}
      </Button>
    </form>
  )
}
