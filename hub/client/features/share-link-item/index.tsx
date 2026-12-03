import { TrashIcon } from "@primer/octicons-react"
import { Button, Text } from "@primer/react-brand"

import { HubIconButton } from "@components/hub-icon-button"
import { ShareLinkRow } from "@features/share-link-row"
import { SharePasswordFields } from "@features/share-password-fields"
import type { ShareLinkItemProps } from "./types"

import "./styles.css"

/** Shows one active share link and owns its browser actions. */
export function ShareLinkItem({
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
  passwordDraftKey,
}: ShareLinkItemProps) {
  const hiddenFields = (
    <>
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
        // A link that needs a password opens its control, so the owner sees how to fix it.
        <details
          className="share-link-item__password"
          open={!shareLink.password.hasPassword && passwordLabels.fields.required}
        >
          <summary>
            {shareLink.password.hasPassword ? passwordLabels.change : passwordLabels.add}
          </summary>
          <form
            action={shareLink.password.path}
            method="post"
            className="share-link-item__password-form"
          >
            <input type="hidden" name="_method" value="patch" />
            {hiddenFields}
            <SharePasswordFields
              key={passwordDraftKey}
              password={{ ...passwordLabels.fields, required: true }}
              disabled={busy}
            >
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
                {shareLink.password.hasPassword && !passwordLabels.fields.required ? (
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
              {shareLink.password.hasPassword && !passwordLabels.fields.required ? (
                <Text as="p" size="100" className="share-link-item__remove-note">
                  {passwordLabels.removeNote}
                </Text>
              ) : null}
            </SharePasswordFields>
          </form>
        </details>
      ) : null}
    </ShareLinkRow>
  )
}
