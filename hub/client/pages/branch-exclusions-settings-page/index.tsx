import { useId, useRef, useState } from "react"

import { XIcon } from "@primer/octicons-react"
import { Button, FormControl, Heading, IconButton, Text, TextInput } from "@primer/react-brand"

import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { HubContentPageHeader } from "@components/hub-content-page-header"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { branchExclusionsInput } from "@utils/branch-exclusions-input"
import { branchPrefixError } from "@utils/branch-prefix-error"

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
  onReload,
}: {
  data: BranchExclusionsSettingsData
  busy?: boolean
  checking?: boolean
  stale?: boolean
  error?: string | null
  proposal?: BranchExclusionsProposal | null
  onCheck: () => void
  onSubmit: (prefixes: string[]) => void
  onReload: () => void
}) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const sequence = useRef(data.prefixes.length)
  const [rows, setRows] = useState(
    data.prefixes.map((value, key) => ({ key, value, original: value })),
  )
  const [entry, setEntry] = useState("")
  const [addError, setAddError] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  const helpButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const addInput = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const prefixes = rows.map(({ value, original }) =>
    value === original ? value : value.trim().replace(/([^/])$/u, "$1/"),
  )
  const rowErrors = prefixes.map(
    (prefix, index) =>
      branchPrefixError(prefix) ??
      (prefixes.indexOf(prefix) !== index ? "This prefix is already in the list." : null),
  )
  const dirty = JSON.stringify(prefixes) !== JSON.stringify(data.prefixes)
  const permissionProblem = data.permissions.state !== "available"
  const locked = busy || proposal !== null
  const replacement = `${JSON.stringify(
    {
      ...data.configuration,
      hub: { ...data.configuration.hub, excludedBranches: editing ? prefixes : data.prefixes },
    },
    null,
    2,
  )}\n`
  const validation =
    (stale
      ? "The repository configuration changed. Reload this page before proposing changes."
      : prefixes.length > 50
        ? "Use at most 50 prefixes."
        : rowErrors.some(Boolean)
          ? "Fix the highlighted prefixes before creating a pull request."
          : null) ??
    (entry.trim()
      ? "Add or clear the entry before creating a pull request."
      : new TextEncoder().encode(replacement).length > 16 * 1024
        ? "The updated configuration exceeds the 16 KiB file limit."
        : null)
  const result = proposal ? (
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
  ) : null

  function addPrefixes() {
    if (locked) return
    const parsed = branchExclusionsInput(entry, prefixes)
    if (parsed.error || parsed.prefixes.length === 0) {
      setAddError(parsed.error ?? "Enter at least one branch prefix.")
      return
    }
    const additions = parsed.prefixes.map((value) => ({
      key: sequence.current++,
      value,
      original: value,
    }))
    setRows((current) => [...current, ...additions])
    setEntry("")
    setAddError(null)
    addInput.current?.focus()
  }

  return (
    <section className="branch-exclusions-settings">
      <HubContentPageHeader
        headingAs="h1"
        title="Branch exclusions"
        description={data.repositoryName}
      />

      <div className="branch-exclusions-settings__content">
        {permissionProblem ? (
          <HubAlert
            variant={data.permissions.state === "missing" ? "critical" : "warning"}
            title={
              data.permissions.state === "missing"
                ? "GitHub permissions need attention"
                : "Could not check GitHub permissions"
            }
            description={
              data.permissions.state === "missing"
                ? "The GitHub App needs Contents and Pull requests write access to open a pull request."
                : "Hub could not verify GitHub access. Check the connection before creating a pull request."
            }
            action={
              <Button
                ref={helpButton}
                type="button"
                variant="secondary"
                onClick={() => setHelp(true)}
              >
                Review setup
              </Button>
            }
          />
        ) : null}
        {data.workflow.state !== "configured" ? (
          <HubAlert
            variant="warning"
            title={
              data.workflow.state === "missing"
                ? "A selected Build workflow is missing"
                : "Workflow support is not verified"
            }
            description="These settings alone do not skip Builds."
          >
            <details className="branch-exclusions-settings__explanation">
              <summary>About workflow support</summary>
              <Text as="p" size="200">
                {data.workflow.detail}
              </Text>
              <Text as="p" size="200">
                Hub checks whether the selected workflow files exist, not whether they read excluded
                prefixes. Build-workflow support is separate and is not enabled by changing these
                settings.
              </Text>
            </details>
          </HubAlert>
        ) : null}

        <section aria-labelledby={`${id}-list`}>
          <div className="branch-exclusions-settings__list-heading">
            <Heading as="h2" size="6" id={`${id}-list`}>
              Excluded branch prefixes
            </Heading>
            <Button
              ref={editButton}
              type="button"
              variant="secondary"
              disabled={locked}
              onClick={() => {
                setRows(
                  data.prefixes.map((value) => ({
                    key: sequence.current++,
                    value,
                    original: value,
                  })),
                )
                setEntry("")
                setAddError(null)
                setEditing(true)
              }}
            >
              Edit
            </Button>
          </div>
          {data.prefixes.length ? (
            <ul className="branch-exclusions-settings__saved-list">
              {data.prefixes.map((prefix) => (
                <li key={prefix}>
                  <code>{prefix}</code>
                </li>
              ))}
            </ul>
          ) : (
            <Text as="p" variant="muted">
              No branch prefixes are excluded.
            </Text>
          )}
          <Text as="p" size="200" variant="muted">
            Matching is case-sensitive.
          </Text>
        </section>
        {!editing ? result : null}
        {!editing && error ? <HubAlert variant="critical" title={error} /> : null}
      </div>

      {editing ? (
        <CanvasDialog
          title="Edit branch exclusions"
          closeLabel={proposal ? "Close branch exclusions" : "Cancel editing branch exclusions"}
          closeDisabled={busy}
          returnFocusRef={editButton}
          onClose={() => setEditing(false)}
          className="branch-exclusions-settings__dialog"
        >
          <form
            ref={form}
            className="branch-exclusions-settings__editor"
            onSubmit={(event) => {
              event.preventDefault()
              if (!locked && !permissionProblem && dirty && !validation) onSubmit(prefixes)
            }}
          >
            <Text as="p" size="200" variant="muted">
              Create a pull request to update .github/replica.json. Merge it on GitHub to apply your
              changes.
            </Text>
            <FormControl id={`${id}-add`} fullWidth>
              <FormControl.Label>Add prefixes</FormControl.Label>
              <div className="branch-exclusions-settings__add">
                <TextInput
                  id={`${id}-add`}
                  ref={addInput}
                  fullWidth
                  value={entry}
                  placeholder="fix, chore, docs"
                  disabled={locked}
                  aria-describedby={`${id}-add-hint${addError ? ` ${id}-add-error` : ""}`}
                  aria-invalid={!!addError}
                  onChange={(event) => {
                    setEntry(event.target.value)
                    setAddError(null)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      addPrefixes()
                    }
                  }}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData("text")
                    if (!/[\r\n]/u.test(text)) return
                    event.preventDefault()
                    const input = event.currentTarget
                    setEntry(
                      `${entry.slice(0, input.selectionStart ?? entry.length)}${text.replace(/[\r\n]+/gu, " ")}${entry.slice(input.selectionEnd ?? entry.length)}`,
                    )
                    setAddError(null)
                  }}
                />
                <Button type="button" variant="secondary" disabled={locked} onClick={addPrefixes}>
                  Add
                </Button>
              </div>
              <FormControl.Hint id={`${id}-add-hint`}>
                Separate prefixes with spaces, commas, or newlines. A missing / is added.
              </FormControl.Hint>
            </FormControl>
            {addError ? (
              <Text
                as="p"
                id={`${id}-add-error`}
                role="alert"
                className="branch-exclusions-settings__validation"
              >
                {addError}
              </Text>
            ) : null}

            <ol className="branch-exclusions-settings__rows">
              {rows.map((row, index) => (
                <li key={row.key} className="branch-exclusions-settings__row">
                  <div>
                    <TextInput
                      fullWidth
                      monospace
                      value={row.value}
                      disabled={locked}
                      aria-label={`Branch prefix ${index + 1}`}
                      aria-invalid={!!rowErrors[index]}
                      aria-describedby={rowErrors[index] ? `${id}-row-${row.key}` : undefined}
                      onChange={(event) => {
                        const value = event.target.value
                        setRows((current) =>
                          current.map((item) => (item.key === row.key ? { ...item, value } : item)),
                        )
                      }}
                      onBlur={() => {
                        if (rowErrors[index]) return
                        setRows((current) =>
                          current.map((item) =>
                            item.key === row.key ? { ...item, value: prefixes[index]! } : item,
                          ),
                        )
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                          event.preventDefault()
                          event.currentTarget.blur()
                          addInput.current?.focus()
                        }
                      }}
                    />
                    {rowErrors[index] ? (
                      <Text
                        as="p"
                        size="100"
                        id={`${id}-row-${row.key}`}
                        className="branch-exclusions-settings__validation"
                      >
                        {rowErrors[index]}
                      </Text>
                    ) : null}
                  </div>
                  <IconButton
                    type="button"
                    icon={XIcon}
                    variant="invisible"
                    aria-label={`Remove ${row.value || `prefix ${index + 1}`}`}
                    disabled={locked}
                    onClick={() => {
                      const next = form.current?.querySelector<HTMLInputElement>(
                        `[aria-label="Branch prefix ${index + 2}"]`,
                      )
                      setRows((current) => current.filter((item) => item.key !== row.key))
                      if (next) next.focus()
                      else addInput.current?.focus()
                    }}
                  />
                </li>
              ))}
            </ol>
            {!rows.length ? (
              <Text as="p" variant="muted">
                No branch prefixes will be excluded.
              </Text>
            ) : null}
            {validation ? (
              <Text as="p" role="alert" className="branch-exclusions-settings__validation">
                {validation}
              </Text>
            ) : null}
            {stale ? (
              <Button type="button" variant="secondary" disabled={busy} onClick={onReload}>
                Reload and discard edits
              </Button>
            ) : null}
            {permissionProblem ? (
              <div className="branch-exclusions-settings__help-inline">
                <HubAlert
                  variant={data.permissions.state === "missing" ? "critical" : "warning"}
                  title="Automatic pull request creation is unavailable"
                  description={data.permissions.detail}
                />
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
                    Copy this configuration. On GitHub, replace .github/replica.json (or create it
                    if missing), review the diff, and choose a new branch and pull request. Copying
                    does not save the change.
                  </Text>
                  {!validation ? (
                    <CopyableCodeBlock code={replacement} label="Proposed .github/replica.json" />
                  ) : (
                    <Text as="p">Fix the draft before copying the configuration.</Text>
                  )}
                </details>
              </div>
            ) : null}
            {error ? <HubAlert variant="critical" title={error} /> : null}
            {busy ? (
              <Text as="p" role="status">
                Creating the pull request. Wait for the result before closing this dialog.
              </Text>
            ) : null}
            {result}
            <div className="branch-exclusions-settings__actions">
              <Button
                type="submit"
                variant="primary"
                disabled={locked || permissionProblem || !dirty || !!validation}
              >
                {busy ? "Creating pull request..." : "Create pull request"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                {proposal ? "Close" : "Cancel"}
              </Button>
            </div>
          </form>
        </CanvasDialog>
      ) : null}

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
            <Text as="p" size="200" variant="muted">
              You can still edit the list and copy the proposed configuration from the editor to
              open a pull request manually.
            </Text>
          </div>
        </CanvasDialog>
      ) : null}
    </section>
  )
}
