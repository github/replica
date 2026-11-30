import { PlugIcon } from "@primer/octicons-react"
import { Button } from "@primer/react-brand"

import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { HubContentPageHeader } from "@components/hub-content-page-header"
import { HubToast } from "@components/hub-toast"
import { LearningActivityGrid } from "@features/learning-activity-grid"
import { LearningsLibrary } from "@features/learnings-library"
import { RepositoryWorkspace } from "@features/repository-workspace"

import type { LearningsPageData } from "./types"
import "./styles.css"

/**
 * Shows a repository's learnings. Members browse; repository administrators also decide
 * which learnings agents get.
 */
export function LearningsPage({ data }: { data: LearningsPageData }) {
  return (
    <RepositoryWorkspace data={data}>
      {data.accessDenied ? (
        <div className="learnings-page">
          <HubContentPageHeader headingAs="h1" title="Learnings" />
          <HubAlert title={data.accessDeniedLabel} variant="warning" />
        </div>
      ) : (
        <LearningsContent data={data} />
      )}
    </RepositoryWorkspace>
  )
}

function LearningsContent({ data }: { data: Extract<LearningsPageData, { accessDenied: false }> }) {
  // A selected learning replaces the overview so its decisions have the page's focus.
  // The library keeps one position in the tree so React does not remount it, which
  // would lose the focus handling when someone opens or closes a learning.
  const overview = !data.library.selected

  return (
    <div className="learnings-page">
      {overview ? (
        <HubContentPageHeader
          headingAs="h1"
          title="Learnings"
          trailing={
            data.evaluationsPath || data.run ? (
              <div className="learnings-page__header-actions">
                {data.run ? (
                  <form action={data.run.path} method="post">
                    <input type="hidden" name="authenticity_token" value={data.authenticityToken} />
                    <Button type="submit" variant="secondary">
                      Find learnings now
                    </Button>
                  </form>
                ) : null}
                {data.evaluationsPath ? (
                  <Button as="a" href={data.evaluationsPath} variant="subtle">
                    Evaluation settings
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
        />
      ) : null}
      {data.alert ? <HubAlert title={data.alert} variant="critical" /> : null}
      {data.notice ? <HubToast title={data.notice} /> : null}
      {overview && data.loadError ? <HubAlert title={data.loadError} variant="critical" /> : null}
      {overview && data.copilotWarning ? (
        <HubAlert title={data.copilotWarning} variant="warning" />
      ) : null}
      {overview && data.soloNotice ? <HubAlert title={data.soloNotice} variant="info" /> : null}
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
      {overview && data.runHistory ? (
        <details className="learnings-page__run-history">
          <summary>Recent runs · {data.runHistory.runs[0]?.state}</summary>
          {data.runHistory.credits !== null ? (
            <p>Copilot usage: {data.runHistory.credits} AI credits</p>
          ) : null}
          <ul>
            {data.runHistory.runs.map((run) => (
              <li key={run.id}>
                <strong>
                  Run {run.id}: {run.state}
                </strong>{" "}
                · {run.started}
                {run.result ? <p>{run.result}</p> : null}
                {run.usage ? <p>{run.usage}</p> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {overview && data.soloNotice ? (
        <LearningActivityGrid activity={data.activity} today={data.today} />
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

      <LearningsLibrary data={data.library} authenticityToken={data.authenticityToken} />
    </div>
  )
}
