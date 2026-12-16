import { MarkGithubIcon } from "@primer/octicons-react"
import { Button, Heading, Link, LinkButton, Text } from "@primer/react"

import { HubToast } from "@components/hub-toast"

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

          {data.kind === "approval" ? (
            <>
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
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busy || data.canApprove === false}
                >
                  {data.approveLabel}
                </Button>
                <LinkButton href={data.cancelPath} variant="default">
                  {data.cancelLabel}
                </LinkButton>
              </form>
            </>
          ) : (
            <>
              {data.notice ? <HubToast title={data.notice} /> : null}
              {data.createPath && data.createLabel ? (
                <LinkButton href={data.createPath} variant="primary">
                  {data.createLabel}
                </LinkButton>
              ) : null}
              {data.grants.length ? (
                <ul className="canvas-pairings__grants">
                  {data.grants.map((grant) => (
                    <li key={grant.id} className="canvas-pairings__grant">
                      <div>
                        <strong>{grant.repository}</strong>
                        <Text as="p" className="canvas-pairings__explanation">
                          {grant.expiresLabel}
                        </Text>
                      </div>
                      <form action={grant.revokePath} method="post">
                        <input type="hidden" name="_method" value="delete" />
                        <Button type="submit" variant="default" size="small" disabled={busy}>
                          {data.revokeLabel}
                        </Button>
                      </form>
                    </li>
                  ))}
                </ul>
              ) : (
                <Text as="p" className="canvas-pairings__explanation">
                  {data.emptyLabel}
                </Text>
              )}
              <LinkButton href={data.backPath} variant="default">
                {data.backLabel}
              </LinkButton>
            </>
          )}
        </section>
      </div>
    </Container>
  )
}
