import { Button, Heading, LinkButton, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { ReplicaLogo } from "@components/replica-logo"

import type { CurrentSessionPageData } from "./types"
import "./styles.css"

export function CurrentSessionPage({ data }: { data: CurrentSessionPageData }) {
  return (
    <main className="current-session-page">
      <ReplicaLogo />
      <section className="current-session-page__card">
        <Heading as="h1" variant="small">
          {data.heading}
        </Heading>
        <Text as="p">{data.description}</Text>
        {data.notice ? <HubAlert title={data.notice} variant="success" /> : null}
        <Text as="p">
          <strong>{data.roleLabel}</strong>
        </Text>
        {data.administratorPath && data.administratorLabel ? (
          <LinkButton href={data.administratorPath} variant="default">
            {data.administratorLabel}
          </LinkButton>
        ) : null}
        <form action={data.signOutPath} method="post">
          <Button type="submit" variant="primary">
            {data.signOutLabel}
          </Button>
        </form>
      </section>
    </main>
  )
}
