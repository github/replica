import {
  Banner,
  Button,
  FormControl,
  Heading,
  Label,
  Link,
  Text,
  Textarea,
  TextInput,
} from "@primer/react"
import { useState } from "react"

import type { EnsembleSessionsResponse } from "@utils/ensemble-session/types"
import { PrimerScope } from "@components/primer-scope"
import { EnsembleSeatCard } from "@components/ensemble-seat-card"

import "./styles.css"

export interface EnsembleSessionsPageProps {
  /** Null when this Hub does not offer Ensemble. */
  overview: EnsembleSessionsResponse | null
  sessionHref: (sessionId: string) => string
  pending: boolean
  error?: string | null
  defaultTitle: string
  defaultBrief: string
  onCreate: (input: { title: string; brief: string }) => void
}

/** Starts an Ensemble session from a brief and lists earlier sessions in the repository. */
export function EnsembleSessionsPage({
  overview,
  sessionHref,
  pending,
  error,
  defaultTitle,
  defaultBrief,
  onCreate,
}: EnsembleSessionsPageProps) {
  const [title, setTitle] = useState(defaultTitle)
  const [brief, setBrief] = useState(defaultBrief)
  return (
    <PrimerScope>
      <div className="ensemble-sessions-page">
        <header>
          <Text as="p" className="ensemble-sessions-page__eyebrow">
            Replica × Ensemble
          </Text>
          <Heading as="h1">Intelligence, in concert.</Heading>
          <Text as="p" className="ensemble-sessions-page__lead">
            Product, Forge, Loom, and Echo work on one prototype. Each seat may change only what its
            role allows, and people decide what ships.
          </Text>
        </header>

        {!overview ? (
          <Banner
            title="Ensemble is not enabled"
            description="This Hub does not offer Ensemble. An operator can enable it with REPLICA_ENSEMBLE_ENABLED=true."
            variant="info"
          />
        ) : (
          <>
            {overview.seatOrigin === "scripted" ? (
              <Banner
                title="Scripted seats"
                description="This Hub runs Ensemble with scripted demonstration seats. Their output is labelled as scripted; policy checks, decisions, and events are real."
                variant="info"
              />
            ) : null}
            <section aria-labelledby="ensemble-seats" className="ensemble-sessions-page__section">
              <Heading as="h2" id="ensemble-seats" className="ensemble-sessions-page__title">
                Seats
              </Heading>
              <div className="ensemble-sessions-page__seats">
                {overview.seats.map((seat) => (
                  <EnsembleSeatCard
                    key={seat.id}
                    name={seat.name}
                    responsibility={seat.responsibility}
                    mutationScope={seat.mutationScope}
                    status={`Approval: ${seat.approvalPolicy === "human" ? "people only" : seat.approvalPolicy}.`}
                  />
                ))}
              </div>
            </section>

            <section aria-labelledby="ensemble-new" className="ensemble-sessions-page__section">
              <Heading as="h2" id="ensemble-new" className="ensemble-sessions-page__title">
                Start a collaborative prototype
              </Heading>
              {error ? (
                <Banner
                  title="The session was not started"
                  description={error}
                  variant="critical"
                />
              ) : null}
              <form
                className="ensemble-sessions-page__form"
                onSubmit={(event) => {
                  event.preventDefault()
                  onCreate({ title, brief })
                }}
              >
                <FormControl required>
                  <FormControl.Label>Title</FormControl.Label>
                  <TextInput
                    block
                    maxLength={200}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </FormControl>
                <FormControl required>
                  <FormControl.Label>Brief</FormControl.Label>
                  <FormControl.Caption>
                    Product frames acceptance criteria from this brief; the other seats work against
                    them.
                  </FormControl.Caption>
                  <Textarea
                    block
                    rows={5}
                    maxLength={4000}
                    value={brief}
                    onChange={(event) => setBrief(event.target.value)}
                  />
                </FormControl>
                <Button type="submit" variant="primary" disabled={pending}>
                  {pending ? "Starting…" : "Start session"}
                </Button>
              </form>
            </section>

            <section aria-labelledby="ensemble-history" className="ensemble-sessions-page__section">
              <Heading as="h2" id="ensemble-history" className="ensemble-sessions-page__title">
                Sessions
              </Heading>
              {overview.sessions.length ? (
                <ul className="ensemble-sessions-page__list">
                  {overview.sessions.map((session) => (
                    <li key={session.id}>
                      <Link href={sessionHref(session.id)}>{session.title}</Link>{" "}
                      <Label variant={session.state === "approved" ? "success" : "secondary"}>
                        {session.state}
                      </Label>
                    </li>
                  ))}
                </ul>
              ) : (
                <Text as="p">No sessions yet.</Text>
              )}
            </section>
          </>
        )}

        <footer className="ensemble-sessions-page__footer">
          <Text as="p">
            Built on GitHub&apos;s Replica design harness. Extended by Agents &amp; Humans. An
            independent experiment, not a GitHub product or partnership.
          </Text>
        </footer>
      </div>
    </PrimerScope>
  )
}
