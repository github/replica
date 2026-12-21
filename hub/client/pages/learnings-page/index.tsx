import { PlugIcon } from "@primer/octicons-react"
import { Heading, LinkButton } from "@primer/react"

import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"
import { LearningActivityGrid } from "@features/learning-activity-grid"
import { LearningsLibrary } from "@features/learnings-library"
import { RepositoryWorkspace } from "@features/repository-workspace"

import { RequestLearningRun } from "./request-learning-run"
import type { LearningsPageData } from "./types"
import "./styles.css"

/**
 * Shows a repository's learnings. Members browse; repository administrators also decide
 * which learnings agents get.
 */
export function LearningsPage({
  data,
  actionError = null,
}: {
  data: LearningsPageData
  actionError?: { error: string } | null
}) {
  return (
    <RepositoryWorkspace data={data}>
      {data.accessDenied ? (
        <div className="learnings-page">
          <header className="repository-page-header">
            <Heading as="h1" variant="large">
              Learnings
            </Heading>
          </header>
          <div className="learnings-page__denied">
            <HubAlert title={data.accessDeniedLabel} variant="warning" />
          </div>
        </div>
      ) : (
        <LearningsContent data={data} actionError={actionError} />
      )}
    </RepositoryWorkspace>
  )
}

function LearningsContent({
  data,
  actionError,
}: {
  data: Extract<LearningsPageData, { accessDenied: false }>
  actionError: { error: string } | null
}) {
  // A selected learning replaces the overview so its decisions have the page's focus.
  // The library keeps one position in the tree so React does not remount it, which
  // would lose the focus handling when someone opens or closes a learning.
  const overview = !data.library.selected

  const actions =
    data.settingsPath || data.run ? (
      <div className="learnings-page__header-actions">
        {data.run ? <RequestLearningRun {...data.run} /> : null}
        {data.settingsPath ? (
          <LinkButton href={data.settingsPath} variant="invisible">
            Settings
          </LinkButton>
        ) : null}
      </div>
    ) : null
  const notices = (
    <>
      {data.alert ? <HubAlert title={data.alert} variant="critical" /> : null}
      {data.notice ? <HubToast title={data.notice} /> : null}
      {overview && data.loadError ? <HubAlert title={data.loadError} variant="critical" /> : null}
      {overview && data.copilotWarning ? (
        <HubAlert
          title={data.copilotWarning}
          variant="warning"
          action={
            data.copilotPath ? (
              <LinkButton href={data.copilotPath} variant="default" size="small">
                Connect Copilot
              </LinkButton>
            ) : undefined
          }
        />
      ) : null}
      {overview && data.soloNotice ? <HubAlert title={data.soloNotice} variant="info" /> : null}
      {overview && data.firstRunNotice ? (
        <HubAlert title={data.firstRunNotice} variant="info" />
      ) : null}
      {overview && data.localLearningSetupCommand ? (
        <HubAlert
          title="Set up local learning mode to find learnings in this checkout."
          description="From your prototype checkout, replace <replica-checkout> with your Replica checkout path, then run this command. Start Copilot CLI with the command it prints."
          variant="info"
        >
          <CopyableCodeBlock
            code={data.localLearningSetupCommand}
            label="Local learning mode setup command"
          />
        </HubAlert>
      ) : null}
      {overview && data.identityNotice ? (
        <HubAlert title={data.identityNotice} variant="warning" />
      ) : null}
      {overview && !data.soloNotice && !data.localLearningSetupCommand ? (
        <section
          className="learnings-page__agent-connection"
          aria-label="Using learnings with agents"
        >
          <PlugIcon className="learnings-page__agent-connection-icon" size={16} />
          <p>
            Shared guidance from your team’s prototype reviews.
            {data.agentsPath ? (
              <>
                {" "}
                Use these learnings in your agent through MCP.{" "}
                <a href={data.agentsPath}>Connect an agent</a>
              </>
            ) : null}
          </p>
        </section>
      ) : null}

      {overview ? <LearningActivityGrid activity={data.activity} today={data.today} /> : null}
    </>
  )

  return (
    <div className="learnings-page">
      <LearningsLibrary
        data={data.library}
        error={actionError}
        actions={actions}
        notices={notices}
      />
    </div>
  )
}
