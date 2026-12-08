import { LinkExternalIcon } from "@primer/octicons-react"
import { Checkbox, FormControl, Heading, Text } from "@primer/react-brand"
import { useId } from "react"

import { CopyableTextInput } from "@components/copyable-text-input"
import { HubAlert } from "@components/hub-alert"
import { HubIconButton } from "@components/hub-icon-button"
import { HubToast } from "@components/hub-toast"
import { PrototypeWorkspace } from "@features/prototype-workspace"
import { ShareLinkItem } from "@features/share-link-item"
import { ShareLinksForm } from "@features/share-links-form"
import { ShareLinksContent } from "@features/share-links-content"
import type { ShareLinksIndexPageData } from "./types"
import { ShareControlSettings } from "@features/prototype-canvas-share-links/share-control-settings"
import { shareCopy } from "@hooks/use-canvas-share-links/en"
import { withControlQuery } from "@utils/prototype-controls-url/with-control-query"
import { withViewMode } from "@utils/prototype-controls-url/with-view-mode"
import type { useShareControlSettings } from "@hooks/use-prototype-share-control-settings"
import type { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"

/** Offers the internal link to the latest successful Build and manages its public links. */
export function ShareLinksIndexPage({
  data,
  sourceControlQuery = "",
  controlSettings,
  previewPreference,
  busy = false,
  passwordDraftKey = 0,
}: {
  data: ShareLinksIndexPageData
  sourceControlQuery?: string
  controlSettings?: ReturnType<typeof useShareControlSettings>
  /** Remembers whether internal links open the preview without Hub's interface. */
  previewPreference?: ReturnType<typeof useShareFullScreenPreview>
  busy?: boolean
  /** Changes after each saved link or password, so the next one gets a new generated password. */
  passwordDraftKey?: number
}) {
  const fullScreenPreviewId = useId()
  const hasExportLinks = data.shareLinks.some((link) => link.publicExport)
  const internalUrl =
    data.internalPath && !controlSettings?.blocked
      ? withViewMode(
          withControlQuery(data.internalPath, controlSettings?.query ?? ""),
          previewPreference?.fullScreenPreview ?? true,
        )
      : null
  return (
    <PrototypeWorkspace data={data}>
      <ShareLinksContent
        labels={data}
        feedback={
          <>
            {controlSettings ? (
              <ShareControlSettings
                {...controlSettings}
                publishedVersionDiffers={false}
                copy={data.controlSettingsCopy}
              />
            ) : null}
            {controlSettings?.included && data.publicSharingEnabled && hasExportLinks ? (
              <Text as="p" className="share-links__group-description">
                {shareCopy.exportControlSettingsUnavailable}
              </Text>
            ) : null}
            <section className="share-links__internal" aria-label={data.internalHeading}>
              <div>
                <Heading as="h2" size="5">
                  {data.internalHeading}
                </Heading>
                <Text as="p" className="share-links__group-description">
                  {data.internalDescription}
                </Text>
              </div>
              {internalUrl ? (
                <>
                  <div className="share-link-item__actions">
                    <CopyableTextInput
                      value={internalUrl}
                      label={data.internalHeading}
                      copyLabel={data.internalCopyLabel}
                      copiedLabel={data.copiedLabel}
                      copyErrorLabel={data.copyErrorLabel}
                    />
                    <HubIconButton
                      as="a"
                      href={internalUrl}
                      target="_blank"
                      rel="noopener"
                      icon={LinkExternalIcon}
                      aria-label={data.internalOpenLabel}
                      description={data.internalOpenLabel}
                    />
                  </div>
                  {previewPreference ? (
                    <FormControl id={fullScreenPreviewId}>
                      <Checkbox
                        checked={previewPreference.fullScreenPreview}
                        onChange={(event) => previewPreference.onChange(event.target.checked)}
                      />
                      <FormControl.Label>{data.fullScreenPreviewLabel}</FormControl.Label>
                    </FormControl>
                  ) : null}
                  {previewPreference?.error ? <p role="alert">{previewPreference.error}</p> : null}
                </>
              ) : (
                <p role="status">{data.internalUnavailableLabel}</p>
              )}
            </section>
          </>
        }
        externalWarning={
          data.publicLinkWarning && data.publicSharingEnabled && data.canManage !== false ? (
            <HubAlert
              title={data.publicLinkWarning.title}
              description={data.publicLinkWarning.description}
              variant="warning"
              className="share-links__external-warning"
            />
          ) : null
        }
        externalFeedback={
          <>
            {data.alert ? (
              <HubAlert title={data.alert} variant="critical" layout="compact" />
            ) : null}
            {data.notice ? <HubToast title={data.notice} /> : null}
            {!data.publicSharingEnabled ? (
              <HubAlert title={data.disabledLabel} variant="warning" layout="compact" />
            ) : null}
            {data.canManage === false && data.readOnlyLabel ? (
              <HubAlert title={data.readOnlyLabel} variant="warning" layout="compact" />
            ) : null}
          </>
        }
        form={
          data.publicSharingEnabled &&
          data.selectedBuild &&
          data.canManage !== false &&
          !data.unshareableHeading ? (
            <ShareLinksForm
              data={data.form}
              action={data.form.createPath}
              busy={busy}
              disabled={busy}
              fieldsDisabled={busy}
              passwordDraftKey={passwordDraftKey}
              hiddenFields={
                <>
                  <input type="hidden" name="control_query" value={sourceControlQuery} />
                  {data.managementBuildNumber ? (
                    <input
                      type="hidden"
                      name="management_build"
                      value={data.managementBuildNumber}
                    />
                  ) : null}
                  <input
                    type="hidden"
                    name="share_link[build_number]"
                    value={data.selectedBuild.number}
                  />
                </>
              }
            />
          ) : null
        }
        formUnavailable={
          data.publicSharingEnabled && data.canManage !== false ? (
            data.unshareableHeading ? (
              <section className="share-links__empty">
                <Heading as="h3" size="5">
                  {data.unshareableHeading}
                </Heading>
                <Text as="p" className="share-links__empty-description">
                  {data.unshareableLabel}
                </Text>
              </section>
            ) : undefined
          ) : null
        }
        showEmpty={data.publicSharingEnabled && !controlSettings?.blocked}
        hasLinks={
          data.publicSharingEnabled && !controlSettings?.blocked && data.shareLinks.length > 0
        }
        links={(data.publicSharingEnabled && !controlSettings?.blocked ? data.shareLinks : []).map(
          (shareLink) => (
            <ShareLinkItem
              key={shareLink.id}
              shareLink={{
                ...shareLink,
                // The public export reader ignores option settings.
                url: shareLink.publicExport
                  ? shareLink.url
                  : withControlQuery(shareLink.url, controlSettings?.query ?? ""),
              }}
              controlQuery={sourceControlQuery}
              managementBuildNumber={data.managementBuildNumber}
              copiedLabel={data.copiedLabel}
              copyErrorLabel={data.copyErrorLabel}
              copyLabel={data.copyLabel}
              deleteLabel={data.deleteLabel}
              cancelLabel={data.cancelLabel}
              openLabel={data.openLabel}
              canDelete={data.canManage !== false}
              openInNewTab={data.openInNewTab}
              busy={busy}
              passwordLabels={data.passwordLabels}
              passwordDraftKey={passwordDraftKey}
            />
          ),
        )}
        afterLinks={
          data.inactiveShareLinks?.length ? (
            <section aria-label="Inactive share links">
              <Text as="p" weight="semibold">
                Inactive share links
              </Text>
              <ul>
                {data.inactiveShareLinks.map((link) => (
                  <li key={link.id}>
                    <a href={link.url}>{link.label}</a> — {link.stateLabel}
                  </li>
                ))}
              </ul>
            </section>
          ) : null
        }
      />
    </PrototypeWorkspace>
  )
}
