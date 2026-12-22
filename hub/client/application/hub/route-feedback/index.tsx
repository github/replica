import { Button, Heading, LinkButton, Text } from "@primer/react"

import { ReplicaLogo } from "@components/replica-logo"

import "./styles.css"

interface Props {
  kind: "loading" | "error"
  heading: string
  description: string
  status?: number
  onRetry?: () => void
  retrying?: boolean
  embedded?: boolean
}

export function RouteFeedback({
  kind,
  heading,
  description,
  status,
  onRetry,
  retrying = false,
  embedded = false,
}: Props) {
  const Container = embedded ? "section" : "main"
  return (
    <Container className="hub-route-feedback" tabIndex={-1}>
      <div className="hub-route-feedback__content" role={kind === "error" ? "alert" : "status"}>
        <div className="hub-route-feedback__logo" aria-hidden="true">
          <ReplicaLogo />
        </div>
        {status !== undefined ? <Text size="small">{status}</Text> : null}
        <Heading as="h1" variant="small">
          {heading}
        </Heading>
        <Text as="p" className="primer-text-muted">
          {description}
        </Text>
        {kind === "error" ? (
          <div className="hub-route-feedback__actions">
            {onRetry ? (
              <Button variant="primary" onClick={onRetry} disabled={retrying}>
                {retrying ? "Retrying…" : "Try again"}
              </Button>
            ) : null}
            <LinkButton href={embedded ? "/repositories" : "/"} variant="default">
              Repositories
            </LinkButton>
          </div>
        ) : null}
      </div>
    </Container>
  )
}
