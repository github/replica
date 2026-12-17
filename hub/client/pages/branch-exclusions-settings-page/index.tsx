import { useId, useRef, useState } from "react"

import { CheckIcon, LinkExternalIcon, PencilIcon, UndoIcon, XIcon } from "@primer/octicons-react"
import {
  Button,
  FormControl,
  Heading,
  IconButton,
  Link,
  PageHeader,
  Text,
  TextInput,
} from "@primer/react"

import { CopyableCodeBlock } from "@components/copyable-code-block"
import { HubAlert } from "@components/hub-alert"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { branchExclusionsInput } from "@utils/branch-exclusions-input"
import { branchPrefixError } from "@utils/branch-prefix-error"
import { replaceBranchExclusionsConfig } from "@utils/replace-branch-exclusions-config"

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
  const [rows, setRows] = useState<
    { key: number; value: string; original: string | null; removed: boolean }[]
  >(data.prefixes.map((value, key) => ({ key, value, original: value, removed: false })))
  const [rowEdit, setRowEdit] = useState<{ key: number; value: string } | null>(null)
  const editingKey = useRef<number | null>(null)
  const [entry, setEntry] = useState("")
  const [addError, setAddError] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  const helpButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const saveRowButton = useRef<HTMLButtonElement>(null)
  const addInput = useRef<HTMLInputElement>(null)
  const activeRows = rows.filter((row) => !row.removed)
  const prefixes = activeRows.map((row) => {
    const value = rowEdit?.key === row.key ? rowEdit.value : row.value
    return value === row.original ? value : value.trim().replace(/([^/])$/u, "$1/")
  })
  const rowErrors = new Map(
    activeRows.map((row, index) => [
      row.key,
      branchPrefixError(prefixes[index]!) ??
        (prefixes.indexOf(prefixes[index]!) !== prefixes.lastIndexOf(prefixes[index]!)
          ? "This prefix is already in the list."
          : null),
    ]),
  )
  const dirty = JSON.stringify(prefixes) !== JSON.stringify(data.prefixes)
  const permissionProblem = data.permissions.state !== "available"
  const locked = busy || proposal !== null
  const hasPendingEntry = entry.trim().length > 0
  const replacement = replaceBranchExclusionsConfig(
    data.configText,
    editing ? prefixes : data.prefixes,
  )
  const validation =
    (stale
      ? "The repository configuration changed. Reload this page before proposing changes."
      : prefixes.length > 50
        ? "Use at most 50 prefixes."
        : activeRows.some((row) => rowErrors.get(row.key))
          ? "Fix the highlighted prefixes before creating a pull request."
          : null) ??
    (new TextEncoder().encode(replacement).length > 16 * 1024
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
    if (parsed.prefixes.length === 0) {
      setEntry("")
      setAddError(null)
      return
    }
    if (parsed.error) {
      setAddError(parsed.error)
      return
    }
    const additions = parsed.prefixes.map((value) => ({
      key: sequence.current++,
      value,
      original: null,
      removed: false,
    }))
    setRows((current) => [...current, ...additions])
    setEntry("")
    setAddError(null)
    addInput.current?.focus()
  }

  function finishRow(key: number) {
    if (locked || editingKey.current !== key || rowErrors.get(key)) return false
    const value = prefixes[activeRows.findIndex((row) => row.key === key)]
    if (value === undefined) return false
    // A delayed blur must not commit a canceled edit or restore a removed row.
    editingKey.current = null
    setRowEdit(null)
    setRows((current) =>
      current.map((row) => (row.key === key && !row.removed ? { ...row, value } : row)),
    )
    return true
  }

  return (
    <section className="branch-exclusions-settings">
      <PageHeader>
        <PageHeader.TitleArea>
          <PageHeader.Title as="h1">Branch exclusions</PageHeader.Title>
        </PageHeader.TitleArea>
        <PageHeader.Description>{data.repositoryName}</PageHeader.Description>
      </PageHeader>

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
                variant="default"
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
              <Text as="p" size="medium">
                {data.workflow.detail}
              </Text>
              <Text as="p" size="medium">
                Hub checks whether the selected workflow files exist, not whether they read excluded
                prefixes. Build-workflow support is separate and is not enabled by changing these
                settings.
              </Text>
              <Text as="p" size="medium">
                <Link
                  inline
                  href="https://github.com/github/replica/blob/main/hub/docs/branch-exclusions.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Read the branch exclusion workflow guide
                  <LinkExternalIcon size={16} aria-hidden="true" />
                </Link>
              </Text>
            </details>
          </HubAlert>
        ) : null}

        <section aria-labelledby={`${id}-list`}>
          <div className="branch-exclusions-settings__list-heading">
            <Heading as="h2" variant="small" id={`${id}-list`}>
              Excluded branch prefixes
            </Heading>
            <Button
              ref={editButton}
              type="button"
              variant="default"
              disabled={busy || proposal?.state === "created"}
              onClick={() => {
                if (!proposal) {
                  setRows(
                    data.prefixes.map((value) => ({
                      key: sequence.current++,
                      value,
                      original: value,
                      removed: false,
                    })),
                  )
                  editingKey.current = null
                  setRowEdit(null)
                  setEntry("")
                  setAddError(null)
                }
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
            <Text as="p" className="primer-text-muted">
              No branch prefixes are excluded.
            </Text>
          )}
        </section>
        {!editing ? result : null}
        {!editing && error ? <HubAlert variant="critical" title={error} /> : null}
      </div>

      {editing ? (
        <CanvasDialog
          title="Edit branch exclusions"
          closeLabel={proposal ? "Close branch exclusions" : "Cancel editing branch exclusions"}
          closeDisabled={busy}
          descriptionId={`${id}-editor-description`}
          returnFocusRef={editButton}
          onClose={() => setEditing(false)}
          className="branch-exclusions-settings__dialog"
        >
          <form
            className="branch-exclusions-settings__editor"
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || !rowEdit || locked) return
              event.preventDefault()
              event.stopPropagation()
              editingKey.current = null
              setRowEdit(null)
              addInput.current?.focus()
            }}
            onSubmit={(event) => {
              event.preventDefault()
              if (!locked && !permissionProblem && dirty && !hasPendingEntry && !validation) {
                if (rowEdit) finishRow(rowEdit.key)
                onSubmit(prefixes)
              }
            }}
          >
            <Text
              as="p"
              id={`${id}-editor-description`}
              size="medium"
              className="primer-text-muted"
            >
              Create a pull request to update branch exclusions in .github/replica.json.
            </Text>
            <div className="branch-exclusions-settings__add">
              <FormControl id={`${id}-add`}>
                <FormControl.Label>Add prefixes</FormControl.Label>
                <TextInput
                  ref={addInput}
                  block
                  value={entry}
                  placeholder="fix, chore, docs"
                  disabled={locked}
                  aria-describedby={addError ? `${id}-add-error` : undefined}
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
              </FormControl>
              <Button type="button" variant="default" disabled={locked} onClick={addPrefixes}>
                Add
              </Button>
            </div>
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
              {rows.map((row, index) => {
                const change = row.removed
                  ? "Deleted"
                  : row.original === null
                    ? "Added"
                    : row.value !== row.original
                      ? "Edited"
                      : null
                const invalidEdit = rowEdit !== null && !!rowErrors.get(rowEdit.key)
                return (
                  <li
                    key={row.key}
                    className="branch-exclusions-settings__row"
                    data-change={change}
                    aria-label={`${row.value}${change ? ` (${change})` : ""}`}
                  >
                    <div className="branch-exclusions-settings__row-bar">
                      <div className="branch-exclusions-settings__row-value">
                        {rowEdit?.key === row.key ? (
                          <TextInput
                            autoFocus
                            block
                            monospace
                            value={rowEdit.value}
                            disabled={locked}
                            aria-label={`Branch prefix ${index + 1}`}
                            aria-invalid={!!rowErrors.get(row.key)}
                            aria-describedby={
                              rowErrors.get(row.key) ? `${id}-row-${row.key}` : undefined
                            }
                            onChange={(event) =>
                              setRowEdit({ key: row.key, value: event.target.value })
                            }
                            onBlur={(event) => {
                              if (event.relatedTarget !== saveRowButton.current) finishRow(row.key)
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                event.preventDefault()
                                event.stopPropagation()
                                if (finishRow(row.key)) addInput.current?.focus()
                              }
                            }}
                          />
                        ) : row.removed ? (
                          <del>{row.value}</del>
                        ) : (
                          <code>{row.value}</code>
                        )}
                      </div>
                      {change ? (
                        <span className="branch-exclusions-settings__row-status">{change}</span>
                      ) : null}
                      <div className="branch-exclusions-settings__row-actions">
                        {row.removed ? (
                          <IconButton
                            type="button"
                            icon={UndoIcon}
                            size="small"
                            variant="invisible"
                            aria-label={`Restore ${row.value}`}
                            disabled={locked}
                            onClick={() => {
                              setRows((current) =>
                                current.map((item) =>
                                  item.key === row.key ? { ...item, removed: false } : item,
                                ),
                              )
                              addInput.current?.focus()
                            }}
                          />
                        ) : (
                          <>
                            <IconButton
                              ref={rowEdit?.key === row.key ? saveRowButton : undefined}
                              type="button"
                              icon={rowEdit?.key === row.key ? CheckIcon : PencilIcon}
                              size="small"
                              variant="invisible"
                              aria-label={
                                rowEdit?.key === row.key
                                  ? `Save edit for ${row.value}`
                                  : `Edit ${row.value}`
                              }
                              disabled={locked || invalidEdit}
                              onMouseDown={(event) => {
                                // Keep focus on the input until the save click, even in Safari.
                                if (rowEdit?.key === row.key) event.preventDefault()
                              }}
                              onClick={() => {
                                if (rowEdit?.key === row.key) {
                                  if (finishRow(row.key)) addInput.current?.focus()
                                  return
                                }
                                if (rowEdit && !finishRow(rowEdit.key)) return
                                editingKey.current = row.key
                                setRowEdit({ key: row.key, value: row.value })
                              }}
                            />
                            <IconButton
                              type="button"
                              icon={XIcon}
                              size="small"
                              variant="invisible"
                              aria-label={`Remove ${row.value}`}
                              disabled={locked}
                              onClick={() => {
                                const value =
                                  rowEdit?.key === row.key && !rowErrors.get(row.key)
                                    ? prefixes[
                                        activeRows.findIndex((item) => item.key === row.key)
                                      ]!
                                    : row.value
                                if (editingKey.current === row.key) {
                                  editingKey.current = null
                                  setRowEdit(null)
                                }
                                setRows((current) =>
                                  current.flatMap((item) =>
                                    item.key !== row.key
                                      ? [item]
                                      : item.original === null
                                        ? []
                                        : [{ ...item, value, removed: true }],
                                  ),
                                )
                                addInput.current?.focus()
                              }}
                            />
                          </>
                        )}
                      </div>
                    </div>
                    {rowErrors.get(row.key) ? (
                      <Text
                        as="p"
                        size="small"
                        id={`${id}-row-${row.key}`}
                        className="branch-exclusions-settings__validation"
                      >
                        {rowErrors.get(row.key)}
                      </Text>
                    ) : null}
                  </li>
                )
              })}
            </ol>
            {!activeRows.length ? (
              <Text as="p" className="primer-text-muted">
                No branch prefixes will be excluded.
              </Text>
            ) : null}
            {validation && validation !== error ? (
              <Text as="p" role="status" className="branch-exclusions-settings__validation">
                {validation}
              </Text>
            ) : null}
            {stale ? (
              <Button type="button" variant="default" disabled={busy} onClick={onReload}>
                Reload and discard edits
              </Button>
            ) : null}
            <div className="branch-exclusions-settings__help-inline">
              {permissionProblem ? (
                <>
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
                    <Button type="button" variant="default" disabled={checking} onClick={onCheck}>
                      {checking ? "Checking..." : "Check again"}
                    </Button>
                  </div>
                </>
              ) : null}
              <details>
                <summary>Make this change manually</summary>
                <Text as="p" size="medium">
                  Copy this configuration. On GitHub, replace .github/replica.json (or create it if
                  missing), review the diff, and choose a new branch and pull request. Copying does
                  not save the change.
                </Text>
                {!hasPendingEntry && !validation ? (
                  <CopyableCodeBlock code={replacement} label="Proposed .github/replica.json" />
                ) : (
                  <Text as="p">Fix the draft before copying the configuration.</Text>
                )}
              </details>
            </div>
            {error ? <HubAlert variant="critical" title={error} /> : null}
            {busy ? (
              <Text as="p" role="status">
                Creating the pull request. Wait for the result before closing this dialog.
              </Text>
            ) : null}
            {result}
            <div className="branch-exclusions-settings__actions branch-exclusions-settings__actions--footer">
              <Button
                type="button"
                variant="default"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                {proposal ? "Close" : "Cancel"}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={locked || permissionProblem || !dirty || hasPendingEntry || !!validation}
              >
                {busy ? "Creating pull request..." : "Create pull request"}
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
            <Text as="p" size="medium" className="primer-text-muted">
              Ask the GitHub App owner to enable Contents and Pull requests write access, then
              approve the update in the installation settings.
            </Text>
            <div className="branch-exclusions-settings__actions">
              {data.permissions.settingsUrl ? (
                <a href={data.permissions.settingsUrl} target="_blank" rel="noreferrer">
                  Open GitHub settings
                </a>
              ) : null}
              <Button type="button" variant="default" disabled={checking} onClick={onCheck}>
                {checking ? "Checking..." : "Check again"}
              </Button>
            </div>
            <Text as="p" size="medium" className="primer-text-muted">
              You can still edit the list and copy the proposed configuration from the editor to
              open a pull request manually.
            </Text>
          </div>
        </CanvasDialog>
      ) : null}
    </section>
  )
}
