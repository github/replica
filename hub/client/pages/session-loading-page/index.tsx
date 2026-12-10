import { Spinner, Text } from "@primer/react"

import { ReplicaLogo } from "@components/replica-logo"

import "./styles.css"

export function SessionLoadingPage() {
  return (
    <main className="session-loading-page" aria-live="polite">
      <ReplicaLogo />
      <div className="session-loading-page__status">
        <Spinner srText={null} />
        <Text as="p">Checking your Hub session…</Text>
      </div>
    </main>
  )
}
