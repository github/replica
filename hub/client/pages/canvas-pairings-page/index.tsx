import { MarkGithubIcon } from "@primer/octicons-react"
import { Button, Heading, Link, LinkButton, Text } from "@primer/react"
import { Card } from "@primer/react/experimental"

import { HubToast } from "@components/hub-toast"
import { SettingsHeading } from "@components/settings-heading"

import type { CanvasPairingsPageData } from "./types"

import "./styles.css"

/** Frames the one-time browser approval and its revocable connections in Hub's theme. */
export function CanvasPairingsPage({
  data,
  busy = false,
  embedded = false,
}: {
  data: CanvasPairingsPageData
  busy?: boolean
  embedded?: boolean
}) {
  const Container = embedded ? "section" : "main"
  if (data.kind === "connections") {
    return (
      <Container className="canvas-connections">
        <SettingsHeading title={data.heading} description={data.description} />
        {data.notice ? <HubToast title={data.notice} /> : null}
        {data.createPath && data.createLabel ? (
          <LinkButton href={data.createPath} variant="primary">
            {data.createLabel}
          </LinkButton>
        ) : null}
        {data.grants.length ? (
          <ul className="canvas-pairings__grants" role="list">
            {data.grants.map((grant) => (
              <li key={grant.id}>
                <Card layout="compact" padding="regular" borderRadius="medium">
                  <div className="canvas-connections__grant-content">
                    <div className="canvas-connections__grant-details">
                      <Card.Heading as="h2">{grant.repository}</Card.Heading>
                      <Card.Description>{grant.expiresLabel}</Card.Description>
                    </div>
                    <form action={grant.revokePath} method="post">
                      <input type="hidden" name="_method" value="delete" />
                      <Button type="submit" variant="default" size="small" disabled={busy}>
                        {data.revokeLabel}
                      </Button>
                    </form>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <Text as="p" className="canvas-pairings__explanation">
            {data.emptyLabel}
          </Text>
        )}
      </Container>
    )
  }

  return (
    <Container className="canvas-pairings">
      <div className="canvas-pairings__frame">
        {!embedded ? (
          <header className="canvas-pairings__brand">
            <MarkGithubIcon size={20} aria-hidden="true" />
            <Text weight="semibold">{data.productName}</Text>
          </header>
        ) : null}

        <section className="canvas-pairings__card">
          <Heading as="h1" variant="small">
            {data.heading}
          </Heading>
          <Text as="p" className="canvas-pairings__description">
            {data.description}
          </Text>

          <div className="canvas-pairings__code">
            <Text as="span" className="canvas-pairings__label">
              {data.codeLabel}
            </Text>
            <code>{data.code}</code>
          </div>
          <Text as="p" className="canvas-pairings__explanation">
            {data.codeInstruction}
            {data.codeExpiresLabel ? ` ${data.codeExpiresLabel}` : null}
          </Text>
          <div className="canvas-pairings__repository">
            <Text as="span" className="canvas-pairings__label">
              {data.repositoryLabel}
            </Text>
            <strong>{data.repository}</strong>
          </div>
          <Text as="p" className="canvas-pairings__explanation">
            {data.permissions}
          </Text>
          <Text as="p" className="canvas-pairings__explanation">
            {data.expiration}{" "}
            <Link href={data.connectionsPath} inline>
              {data.connectionsLabel}
            </Link>
            .
          </Text>

          <form action={data.approvePath} method="post" className="canvas-pairings__actions">
            {data.learningsConsentVersion !== undefined ? (
              <input
                type="hidden"
                name="learnings_consent_version"
                value={data.learningsConsentVersion}
              />
            ) : null}
            <LinkButton href={data.cancelPath} variant="default">
              {data.cancelLabel}
            </LinkButton>
            <Button type="submit" variant="primary" disabled={busy || data.canApprove === false}>
              {data.approveLabel}
            </Button>
          </form>
        </section>
      </div>
    </Container>
  )
}
