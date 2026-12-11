import { PencilIcon, SyncIcon } from "@primer/octicons-react"
import { Button, TextInput } from "@primer/react-brand"
import { useEffect, useId, useRef, useState, type RefObject } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { HubAlert } from "@components/hub-alert"

import { CanvasDialog } from "../prototype-canvas-dialog"
import { copy } from "@utils/prototype-canvas/en"
import { HubApproval } from "../prototype-hub-approval"
import type { HubStatus } from "@utils/prototype-canvas/types"

import "./styles.css"

type Props = {
  status: HubStatus | null
  pairing?: HubStatus["pairing"] | null
  connecting: boolean
  error: string
  onConnect: (origin?: string) => Promise<void>
  onSelectHub: (origin: string) => Promise<HubStatus | null>
  onResetHub?: () => Promise<string>
  onCancelPairing?: () => Promise<void>
  onClose: () => void
  hubButtonRef: RefObject<HTMLButtonElement | null>
}

export function HubConnectionDialog({
  status,
  pairing,
  connecting,
  error,
  onConnect,
  onSelectHub,
  onResetHub,
  onCancelPairing,
  onClose,
  hubButtonRef,
}: Props) {
  const originId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [explicitEditing, setExplicitEditing] = useState(false)
  const [initialSubmitted, setInitialSubmitted] = useState(false)
  const [selectingHub, setSelectingHub] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [selectionError, setSelectionError] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const editing = explicitEditing || !status?.hubOrigin || (draft !== null && !initialSubmitted)
  const previousEditing = useRef(editing)
  const origin = draft ?? status?.hubOrigin ?? ""
  const approvalOrigin = pairing ? new URL(pairing.verificationUrl).origin : origin
  const busy = connecting || selectingHub || resetting || cancelling
  const approvalPending = Boolean(pairing) || connecting

  useEffect(() => {
    if (editing && !approvalPending) inputRef.current?.focus()
    else if (previousEditing.current && !approvalPending) editButtonRef.current?.focus()
    previousEditing.current = editing
  }, [editing, approvalPending])

  useEffect(() => {
    if (explicitEditing || draft === null || !initialSubmitted || !status?.hubOrigin) return
    const timeout = window.setTimeout(() => setDraft(null), 0)
    return () => window.clearTimeout(timeout)
  }, [draft, explicitEditing, initialSubmitted, status?.hubOrigin])

  async function submit() {
    if (busy || approvalPending || !status?.repository) return
    setSelectionError("")
    if (editing && status.hubOrigin) {
      setSelectingHub(true)
      try {
        const selected = origin !== status.hubOrigin ? await onSelectHub(origin) : status
        setDraft(null)
        setExplicitEditing(false)
        if (selected?.state === "connected" || selected?.state === "undiscovered") return
      } catch (cause) {
        setSelectionError(cause instanceof Error ? cause.message : String(cause))
        return
      } finally {
        setSelectingHub(false)
      }
    }

    if (!status.hubOrigin) setInitialSubmitted(true)
    void onConnect(status.hubOrigin ? undefined : origin)
  }

  async function reset() {
    if (busy || !onResetHub) return
    setResetting(true)
    setSelectionError("")
    try {
      setDraft(await onResetHub())
      setExplicitEditing(Boolean(status?.hubOrigin))
    } catch (cause) {
      setSelectionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setResetting(false)
    }
  }

  async function cancelApproval() {
    if (!onCancelPairing || cancelling || selectingHub || resetting) return
    setCancelling(true)
    setSelectionError("")
    try {
      await onCancelPairing()
      setInitialSubmitted(false)
      setExplicitEditing(true)
      setDraft(origin)
    } catch {
      // The connection hook reports the failure and keeps the approval.
    } finally {
      setCancelling(false)
    }
  }

  return (
    <CanvasDialog
      title={copy.connectToHub}
      closeLabel={copy.closeConnectionDialog}
      onClose={onClose}
      returnFocusRef={hubButtonRef}
    >
      <p>{copy.connectionDescription}</p>
      {selectionError || error ? (
        <HubAlert
          variant="warning"
          layout="compact"
          title={selectionError || error}
          className="hub-connection-error"
        />
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="hub-connection-origin-field">
          {approvalPending || editing ? (
            <label htmlFor={originId}>{copy.hubUrl}</label>
          ) : (
            <span>{copy.hubUrl}</span>
          )}
          {approvalPending ? (
            <TextInput id={originId} type="url" value={approvalOrigin} readOnly fullWidth />
          ) : editing ? (
            <div className="hub-connection-origin-input">
              <TextInput
                ref={inputRef}
                id={originId}
                type="url"
                value={origin}
                onChange={(event) => {
                  setInitialSubmitted(false)
                  setDraft(event.target.value)
                }}
                required
                fullWidth
                disabled={busy}
                placeholder="https://hub.example.com"
              />
              {onResetHub ? (
                <HubIconButton
                  icon={SyncIcon}
                  variant="invisible"
                  size="small"
                  aria-label={copy.resetHubUrl}
                  disabled={busy}
                  aria-busy={resetting}
                  onClick={() => void reset()}
                />
              ) : null}
            </div>
          ) : (
            <div className="hub-connection-origin">
              <a
                href={status?.hubOrigin && new URL(status.hubOrigin).origin}
                target="_blank"
                rel="noopener noreferrer"
              >
                {status?.hubOrigin}
              </a>
              <HubIconButton
                ref={editButtonRef}
                icon={PencilIcon}
                variant="invisible"
                size="small"
                aria-label={copy.editHubUrl}
                disabled={busy}
                onClick={() => {
                  setSelectionError("")
                  setExplicitEditing(true)
                  setDraft(status?.hubOrigin ?? "")
                }}
              />
            </div>
          )}
        </div>
        {pairing ? (
          <HubApproval
            key={pairing.verificationUrl}
            pairing={pairing}
            onCancelPairing={onCancelPairing ? () => void cancelApproval() : undefined}
            cancelling={cancelling}
          />
        ) : null}
        {!pairing ? (
          <div className="hub-connection-action-row">
            <Button type="submit" variant="primary" disabled={busy || !status?.repository}>
              {selectingHub
                ? copy.connectionStarting
                : connecting
                  ? copy.connectionOpeningBrowser
                  : copy.connectToHub}
            </Button>
            {approvalPending && onCancelPairing ? (
              <Button
                type="button"
                variant="secondary"
                size="medium"
                disabled={cancelling || selectingHub || resetting}
                aria-busy={cancelling}
                onClick={() => void cancelApproval()}
              >
                {copy.cancelHubApproval}
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>
    </CanvasDialog>
  )
}
