import { useRef, useState } from "react"
import { ArrowLeftIcon } from "@primer/octicons-react"
import { Button, Heading, IconButton, Text } from "@primer/react"

import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"

import type { AgentConnectionsPageData } from "./types"
import "./styles.css"

/**
 * Lets people approve a coding agent's request to use their Hub access, and review or
 * revoke the agents they already connected.
 */
export function AgentConnectionsPage({
  data,
  busy = false,
}: {
  data: AgentConnectionsPageData
  busy?: boolean
}) {
  const [connectionToRevoke, setConnectionToRevoke] = useState<string | null>(null)
  const connectionsHeadingRef = useRef<HTMLHeadingElement>(null)

  if (data.view === "approval") {
    return (
      <main className="agent-connections">
        <section aria-labelledby="agent-approval-title" className="agent-connections__approval">
          <Heading as="h1" id="agent-approval-title" variant="small">
            Connect {data.requestingAgent} to Hub?
          </Heading>
          <Text as="p">
            Hub cannot confirm this agent&apos;s name. Approving sends access to{" "}
            <code>{data.destination}</code>.
          </Text>
          {data.localDestination ? null : (
            <HubAlert
              title={`${data.destination} is not on your computer. Approve only if you started this connection and trust that address.`}
              variant="warning"
            />
          )}
          <Text as="p">
            You are signed in as <strong>@{data.signedInAs}</strong>. This agent can read guidance
            and report which learnings it applied for repositories you can access. It can also
            submit Pick &amp; polish notes. Hub stores those notes only for repositories where an
            administrator has allowed note storage. Hub checks access on every request; only people
            can accept or change learnings.
          </Text>
          <Text as="p">
            This does not allow session-message storage, screenshot storage, or automated screenshot
            review. Those choices require separate consent.
          </Text>
          <Text as="p">{data.expiresLabel}</Text>
          <form action={data.decisionPath} className="agent-connections__actions" method="post">
            <input type="hidden" name="session" value={data.session} />
            <Button
              disabled={busy}
              name="decision"
              type="submit"
              value="cancel"
              variant="invisible"
            >
              Cancel
            </Button>
            <Button disabled={busy} name="decision" type="submit" value="approve" variant="primary">
              Approve access
            </Button>
          </form>
        </section>
      </main>
    )
  }

  const selectedConnection = data.connections.find(({ id }) => id === connectionToRevoke)

  return (
    <div className="agent-connections-page">
      <header className="repository-page-header agent-connections__header">
        <IconButton
          as="a"
          href={data.learningsPath}
          aria-label="Back to learnings"
          icon={ArrowLeftIcon}
          variant="invisible"
        />
        <Heading as="h1" variant="small">
          Connect an agent
        </Heading>
      </header>
      <div className="agent-connections">
        <Text as="p" className="agent-connections__intro">
          Set up an agent to use learning guidance from <strong>{data.repositoryName}</strong>.
        </Text>

        <section aria-labelledby="agent-setup-title" className="agent-connections__section">
          <Heading as="h2" id="agent-setup-title" variant="small">
            Add Hub to your agent
          </Heading>
          {data.mcpUrl ? (
            <>
              <Text as="p">
                Copy this configuration into your agent. It contains the Hub address for this
                repository, not a password or access token. Your agent will open a browser when it
                needs you to sign in.
              </Text>
              <CopyableCodeBlock
                code={JSON.stringify({ mcpServers: { replica: { url: data.mcpUrl } } }, null, 2)}
                label="Hub MCP configuration"
              />
            </>
          ) : (
            <Text as="p">
              Hub can connect agents only to GitHub repositories. For a local checkout, use local
              learning mode instead.
            </Text>
          )}
        </section>

        <section aria-labelledby="agent-list-title" className="agent-connections__section">
          <Heading
            as="h2"
            id="agent-list-title"
            ref={connectionsHeadingRef}
            tabIndex={-1}
            variant="small"
          >
            Your connected agents
          </Heading>
          <Text as="p">
            Connected as @{data.signedInAs}. These agents can use your Hub access for any repository
            you can access.
          </Text>
          {data.connections.length ? (
            <ul className="agent-connections__list">
              {data.connections.map((connection) => (
                <li className="agent-connections__item" key={connection.id}>
                  <div>
                    <strong>{connection.name}</strong>
                    <span>
                      {connection.connectedLabel} · {connection.lastUsedLabel}
                    </span>
                  </div>
                  <Button
                    aria-label={`Revoke ${connection.name} access`}
                    disabled={busy}
                    onClick={() => setConnectionToRevoke(connection.id)}
                    type="button"
                    variant="default"
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Text as="p">No agents are connected to your Hub account.</Text>
          )}
        </section>

        {selectedConnection ? (
          <CanvasDialog
            title="Revoke agent access?"
            closeLabel="Close revoke confirmation"
            returnFocusRef={connectionsHeadingRef}
            onClose={() => setConnectionToRevoke(null)}
          >
            <form
              action={selectedConnection.revokePath}
              className="agent-connections__revoke-dialog"
              method="post"
              onSubmit={() => setConnectionToRevoke(null)}
            >
              <input type="hidden" name="_method" value="delete" />
              <Text as="p">
                {selectedConnection.name} will no longer be able to use your Hub account. This does
                not sign you out of Hub or change your repository access.
              </Text>
              <div className="agent-connections__actions">
                <Button
                  onClick={() => setConnectionToRevoke(null)}
                  type="button"
                  variant="invisible"
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  Revoke access
                </Button>
              </div>
            </form>
          </CanvasDialog>
        ) : null}
        {data.notice ? <HubToast title={data.notice} /> : null}
      </div>
    </div>
  )
}
