import { PersonIcon } from "@primer/octicons-react"
import { Banner, Heading, Label, Link, Text } from "@primer/react"

import { EnsembleMark } from "@components/ensemble-mark"
import { EnsembleSeatAvatar } from "@components/ensemble-seat-avatar"
import { PrimerScope } from "@components/primer-scope"
import { EnsembleBriefComposer } from "@features/ensemble-brief-composer"
import type { EnsembleBriefSuggestion } from "@features/ensemble-brief-composer/types"
import type { EnsembleSessionsResponse } from "@utils/ensemble-session/types"

import { ensembleSessionSteps } from "./constants"
import "./styles.css"

export interface EnsembleSessionsPageProps {
  /** Null when this Hub does not offer Ensemble. */
  overview: EnsembleSessionsResponse | null
  sessionHref: (sessionId: string) => string
  pending: boolean
  error?: string | null
  suggestions: EnsembleBriefSuggestion[]
  onCreate: (input: { title: string; brief: string }) => void
}

/** Starts an Ensemble session from a brief and lists earlier sessions in the repository. */
export function EnsembleSessionsPage({
  overview,
  sessionHref,
  pending,
  error,
  suggestions,
  onCreate,
}: EnsembleSessionsPageProps) {
  const scripted = overview?.seatOrigin === "scripted"
  return (
    <PrimerScope>
      <div className="ensemble-sessions-page">
        <header className="ensemble-sessions-page__hero">
          <EnsembleMark className="ensemble-sessions-page__mark" />
          <Text as="p" className="ensemble-sessions-page__eyebrow">
            Replica × Ensemble
          </Text>
          <Heading as="h1" className="ensemble-sessions-page__title">
            What should the team build?
          </Heading>
          <Text as="p" className="ensemble-sessions-page__lead">
            Write the brief. Product frames it, Forge builds a baseline, Loom and Echo propose
            changes, and you choose what stays.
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
            {error ? (
              <Banner title="The session was not started" description={error} variant="critical" />
            ) : null}
            <EnsembleBriefComposer
              seats={overview.seats}
              pending={pending}
              suggestions={suggestions}
              hint={scripted ? "Scripted seats always build the onboarding demo" : null}
              onSubmit={onCreate}
            />

            <section aria-labelledby="ensemble-steps" className="ensemble-sessions-page__section">
              <Heading as="h2" id="ensemble-steps" className="ensemble-sessions-page__subtitle">
                How a session works
              </Heading>
              <ol className="ensemble-sessions-page__steps">
                {ensembleSessionSteps.map((step) => (
                  <li key={step.title} className="ensemble-sessions-page__step">
                    {step.seat ? (
                      <EnsembleSeatAvatar seat={step.seat} size={32} />
                    ) : (
                      <span className="ensemble-sessions-page__you" aria-hidden="true">
                        <PersonIcon size={16} />
                      </span>
                    )}
                    <Text as="p" className="ensemble-sessions-page__step-title">
                      {step.title}
                    </Text>
                    <Text as="p" className="ensemble-sessions-page__step-description">
                      {step.description}
                    </Text>
                  </li>
                ))}
              </ol>
            </section>

            <section aria-labelledby="ensemble-history" className="ensemble-sessions-page__section">
              <Heading as="h2" id="ensemble-history" className="ensemble-sessions-page__subtitle">
                Sessions
              </Heading>
              {overview.sessions.length ? (
                <ul className="ensemble-sessions-page__list">
                  {overview.sessions.map((session) => (
                    <li key={session.id}>
                      <Link href={sessionHref(session.id)}>{session.title}</Link>
                      <Label variant={session.state === "approved" ? "success" : "secondary"}>
                        {session.state}
                      </Label>
                    </li>
                  ))}
                </ul>
              ) : (
                <Text as="p" className="ensemble-sessions-page__empty">
                  No sessions yet.
                </Text>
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
