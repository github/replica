import { useId, useRef, useState } from "react"

import { AlertIcon } from "@primer/octicons-react"
import { Button, FormControl, Text, Textarea } from "@primer/react-brand"

import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { HubContentPageHeader } from "@components/hub-content-page-header"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { branchExclusionsInput } from "@utils/branch-exclusions-input"

import type { BranchExclusionsProposal, BranchExclusionsSettingsData } from "./types"
import "./styles.css"

export function BranchExclusionsSettingsPage({
  data,
  busy = false,
  checking = false,
  stale = false,
  error = null,
  proposal = null,
  onCheck,
  onSubmit,
}: {
  data: BranchExclusionsSettingsData
  busy?: boolean
  checking?: boolean
  stale?: boolean
  error?: string | null
  proposal?: BranchExclusionsProposal | null
  onCheck: () => void
  onSubmit: (prefixes: string[]) => void
}) {
  const id = useId()
  const [value, setValue] = useState(data.prefixes.join("\n"))
  const [help, setHelp] = useState(false)
  const helpButton = useRef<HTMLButtonElement>(null)
  const input = branchExclusionsInput(value)
  const dirty = JSON.stringify(input.prefixes) !== JSON.stringify(data.prefixes)
  const permissionProblem = data.permissions.state !== "available"
  const replacement = `${JSON.stringify(
    {
      ...data.configuration,
      hub: { ...data.configuration.hub, excludedBranches: input.prefixes },
    },
    null,
    2,
  )}\n`
  const validation =
    (stale
      ? "The repository configuration changed. Reload this page before proposing changes."
      : input.error) ??
    (new TextEncoder().encode(replacement).length > 16 * 1024
      ? "The updated configuration exceeds the 16 KiB file limit."
      : null)

  return (
    <section className="branch-exclusions-settings">
      <HubContentPageHeader
        headingAs="h1"
        title="Branch exclusions"
        description={data.repositoryName}
        trailing={
          permissionProblem ? (
            <Button
              ref={helpButton}
              type="button"
              variant="secondary"
              leadingVisual={<AlertIcon />}
              className={
                data.permissions.state === "missing"
                  ? "branch-exclusions-settings__permission-error"
                  : undefined
              }
              onClick={() => setHelp(true)}
            >
              {data.permissions.state === "missing"
                ? "Permissions need attention"
                : "Could not check permissions"}
            </Button>
          ) : null
        }
      />

      <form
        className="branch-exclusions-settings__form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && !proposal && !permissionProblem && dirty && !validation)
            onSubmit(input.prefixes)
        }}
      >
        <FormControl id={id} fullWidth>
          <FormControl.Label>Excluded branch prefixes</FormControl.Label>
          <Textarea
            value={value}
            rows={5}
            resize="vertical"
            placeholder={"fix/\nchore/\ndocs/"}
            disabled={busy || proposal !== null}
            aria-describedby={`${id}-hint${validation ? ` ${id}-error` : ""}`}
            onChange={(event) => setValue(event.target.value)}
          />
          <FormControl.Hint id={`${id}-hint`}>
            One prefix per line. Matching is case-sensitive. Leave empty to exclude none.
          </FormControl.Hint>
        </FormControl>
        {validation ? (
          <Text
            as="p"
            id={`${id}-error`}
            className="branch-exclusions-settings__validation"
            role="alert"
          >
            {validation}
          </Text>
        ) : null}
        {data.workflow.state !== "configured" ? (
          <Text as="p" size="200" variant="muted">
            {data.workflow.detail}
          </Text>
        ) : null}
        {error ? <HubAlert variant="critical" title={error} /> : null}
        {proposal ? (
          <div role="status" className="branch-exclusions-settings__result">
            <HubAlert
              variant={proposal.state === "created" ? "info" : "warning"}
              title={proposal.message}
            />
            {proposal.pullRequestUrl ? (
              <a href={proposal.pullRequestUrl} target="_blank" rel="noreferrer">
                Open pull request on GitHub
              </a>
            ) : null}
            {proposal.branchUrl && !proposal.pullRequestUrl ? (
              <a href={proposal.branchUrl} target="_blank" rel="noreferrer">
                Open proposal branch on GitHub
              </a>
            ) : null}
          </div>
        ) : null}
        <div className="branch-exclusions-settings__actions">
          <Button
            type="submit"
            variant="primary"
            disabled={busy || proposal !== null || permissionProblem || !dirty || !!validation}
          >
            {busy ? "Creating pull request..." : "Create pull request"}
          </Button>
        </div>
        <Text as="p" size="200" variant="muted">
          Hub proposes a change to .github/replica.json. Review and merge it on GitHub to apply it.
        </Text>
      </form>

      {help ? (
        <CanvasDialog
          title="GitHub permissions"
          closeLabel="Close permission help"
          onClose={() => setHelp(false)}
          returnFocusRef={helpButton}
          className="branch-exclusions-settings__dialog"
        >
          <div className="branch-exclusions-settings__help">
            <Text as="p">{data.permissions.detail}</Text>
            <Text as="p" size="200" variant="muted">
              Ask the GitHub App owner to enable Contents and Pull requests write access, then
              approve the update in the installation settings.
            </Text>
            <div className="branch-exclusions-settings__actions">
              {data.permissions.settingsUrl ? (
                <a href={data.permissions.settingsUrl} target="_blank" rel="noreferrer">
                  Open GitHub settings
                </a>
              ) : null}
              <Button type="button" variant="secondary" disabled={checking} onClick={onCheck}>
                {checking ? "Checking..." : "Check again"}
              </Button>
            </div>
            <details>
              <summary>Make this change manually</summary>
              <Text as="p" size="200">
                Copy this configuration. On GitHub, replace .github/replica.json (or create it if
                missing), review the diff, and choose a new branch and pull request. Copying does
                not save the change.
              </Text>
              {validation ? (
                <Text as="p" role="alert">
                  Fix the prefix list before copying the configuration.
                </Text>
              ) : (
                <CopyableCodeBlock code={replacement} label="Proposed .github/replica.json" />
              )}
            </details>
          </div>
        </CanvasDialog>
      ) : null}
    </section>
  )
}
