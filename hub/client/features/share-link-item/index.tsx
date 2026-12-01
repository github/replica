import { TrashIcon } from "@primer/octicons-react"
import { Button, FormControl, TextInput } from "@primer/react-brand"
import { useId } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { ShareLinkRow } from "@features/share-link-row"
import type { ShareLinkItemProps } from "./types"

import "./styles.css"

/** Shows one active share link and owns its browser actions. */
export function ShareLinkItem({
  authenticityToken,
  shareLink,
  copiedLabel,
  copyErrorLabel,
  copyLabel,
  deleteLabel,
  openLabel,
  controlQuery = "",
  managementBuildNumber,
  canDelete = true,
  openInNewTab = true,
  busy = false,
  passwordLabels,
}: ShareLinkItemProps) {
  const passwordId = useId()
  const hiddenFields = (
    <>
      <input type="hidden" name="authenticity_token" value={authenticityToken} />
      <input type="hidden" name="control_query" value={controlQuery} />
      {managementBuildNumber ? (
        <input type="hidden" name="management_build" value={managementBuildNumber} />
      ) : null}
    </>
  )

  return (
    <ShareLinkRow
      shareLink={shareLink}
      copiedLabel={copiedLabel}
      copyErrorLabel={copyErrorLabel}
      copyLabel={copyLabel}
      unavailableLabel={shareLink.unavailable ? shareLink.statusLabel : undefined}
    >
      {shareLink.unavailable ? null : (
        <Button
          as="a"
          href={shareLink.url}
          target={openInNewTab ? "_blank" : undefined}
          rel="noreferrer"
          variant="secondary"
        >
          {openLabel}
        </Button>
      )}

      {canDelete && shareLink.canDelete !== false ? (
        <form
          action={shareLink.deletePath}
          method="post"
          onSubmit={(event) => {
            if (!window.confirm(shareLink.deletePrompt)) event.preventDefault()
          }}
        >
          <input type="hidden" name="_method" value="delete" />
          {hiddenFields}
          <HubIconButton
            type="submit"
            icon={TrashIcon}
            aria-label={deleteLabel}
            title={deleteLabel}
            variant="danger"
            disabled={busy}
          />
        </form>
      ) : null}

      {canDelete && shareLink.password && passwordLabels ? (
        <details className="share-link-item__password">
          <summary>{passwordLabels.summary}</summary>
          <form
            action={shareLink.password.path}
            method="post"
            className="share-link-item__password-form"
          >
            <input type="hidden" name="_method" value="patch" />
            {hiddenFields}
            <FormControl id={passwordId} fullWidth>
              <FormControl.Label>{passwordLabels.field}</FormControl.Label>
              <TextInput
                type="password"
                name="share_link[password]"
                autoComplete="new-password"
                minLength={8}
                disabled={busy}
                fullWidth
              />
              <FormControl.Hint>{passwordLabels.hint}</FormControl.Hint>
            </FormControl>
            <div className="share-link-item__password-actions">
              <Button
                type="submit"
                variant="secondary"
                name="share_link[password_action]"
                value="set"
                disabled={busy}
              >
                {passwordLabels.save}
              </Button>
              {shareLink.password.hasPassword ? (
                <Button
                  type="submit"
                  variant="subtle"
                  name="share_link[password_action]"
                  value="remove"
                  formNoValidate
                  disabled={busy}
                >
                  {passwordLabels.remove}
                </Button>
              ) : null}
            </div>
          </form>
        </details>
      ) : null}
    </ShareLinkRow>
  )
}
