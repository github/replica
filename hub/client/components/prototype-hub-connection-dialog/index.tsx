import { PencilIcon, SyncIcon } from "@primer/octicons-react"
import { Button, IconButton, TextInput } from "@primer/react"
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react"

import { useNativeRequired } from "@hooks/use-native-required"
import { HubAlert } from "@components/hub-alert"

import { CanvasDialog } from "../prototype-canvas-dialog"
import { copy } from "@utils/prototype-canvas/en"
import type { HubStatus } from "@utils/prototype-canvas/types"

import { HubApproval } from "../prototype-hub-approval"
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
  const requiredInputRef = useNativeRequired(true, inputRef)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const editing = explicitEditing || !status?.hubOrigin || (draft !== null && !initialSubmitted)
  const origin = draft ?? status?.hubOrigin ?? ""
  const approvalOrigin = pairing ? new URL(pairing.verificationUrl).origin : origin
  const busy = connecting || selectingHub || resetting || cancelling
  const selectionPending = selectingHub || (connecting && !status?.hubOrigin)
  const approvalPending = Boolean(pairing) || connecting
  const transactionPending = approvalPending || selectingHub || cancelling
  const showInput = editing && !transactionPending
  const previousEditing = useRef(showInput)
  const selectedOrigin = transactionPending ? approvalOrigin : status?.hubOrigin
  const discoveryError =
    !status?.hubOrigin && ["invalid", "unreachable"].includes(status?.discovery?.state || "")
      ? status?.discovery?.message || ""
      : ""
  const alert = selectionError || error || discoveryError

  useLayoutEffect(() => {
    if (transactionPending) return
    if (showInput) inputRef.current?.focus()
    else if (previousEditing.current) editButtonRef.current?.focus()
    previousEditing.current = showInput
  }, [showInput, transactionPending])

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
    if (!onCancelPairing || cancelling || selectionPending || resetting) return
    setCancelling(true)
    setSelectionError("")
    try {
      await onCancelPairing()
      setInitialSubmitted(false)
      setExplicitEditing(true)
      setDraft(approvalOrigin)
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
      initialFocusRef={showInput ? inputRef : undefined}
    >
      <p>{copy.connectionDescription}</p>
      {alert ? (
        <HubAlert
          variant="warning"
          layout="compact"
          title={alert}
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
          {showInput ? <label htmlFor={originId}>{copy.hubUrl}</label> : <span>{copy.hubUrl}</span>}
          {showInput ? (
            <div className="hub-connection-origin-input">
              <TextInput
                ref={requiredInputRef}
                autoFocus={showInput}
                id={originId}
                type="url"
                value={origin}
                onChange={(event) => {
                  setInitialSubmitted(false)
                  setDraft(event.target.value)
                }}
                required
                block
                disabled={busy}
                placeholder="https://hub.example.com"
              />
              {onResetHub ? (
                <IconButton
                  icon={SyncIcon}
                  variant="invisible"
                  size="small"
                  aria-label={copy.resetHubUrl}
                  type="button"
                  disabled={busy}
                  aria-busy={resetting}
                  onClick={() => void reset()}
                />
              ) : null}
            </div>
          ) : (
            <div className="hub-connection-origin">
              <a
                href={selectedOrigin && new URL(selectedOrigin).origin}
                target="_blank"
                rel="noopener noreferrer"
              >
                {selectedOrigin}
              </a>
              <IconButton
                ref={editButtonRef}
                icon={PencilIcon}
                variant="invisible"
                size="small"
                aria-label={copy.editHubUrl}
                type="button"
                disabled={
                  selectionPending ||
                  resetting ||
                  cancelling ||
                  (approvalPending && !onCancelPairing)
                }
                aria-busy={cancelling}
                onClick={() => {
                  if (approvalPending) {
                    void cancelApproval()
                    return
                  }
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
              {selectionPending
                ? copy.connectionStarting
                : connecting
                  ? copy.connectionOpeningBrowser
                  : copy.connectToHub}
            </Button>
            {approvalPending && onCancelPairing ? (
              <Button
                type="button"
                variant="default"
                size="medium"
                disabled={cancelling || selectionPending || resetting}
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
