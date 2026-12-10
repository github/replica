import { LinkIcon } from "@primer/octicons-react"
import { Button, FormControl, Select, TextInput } from "@primer/react"
import { useId, useState } from "react"

import { HubVisuallyHidden } from "@components/hub-visually-hidden"
import { SharePasswordFields } from "@features/share-password-fields"
import { useNativeRequired } from "@hooks/use-native-required"

import type { ShareLinksFormProps } from "./types"
import "./styles.css"

export function ShareLinksForm({
  data,
  action,
  hiddenFields,
  onSubmit,
  label,
  onLabelChange,
  expiration,
  onExpirationChange,
  disabled,
  fieldsDisabled,
  busy,
  error,
  passwordDraftKey,
}: ShareLinksFormProps) {
  const labelId = useId()
  const requiredLabelRef = useNativeRequired<HTMLInputElement>(true)
  const expirationId = useId()
  const versionId = useId()
  const [chosenVersion, setChosenVersion] = useState<number>()
  const version = chosenVersion ?? data.buildNumbers[0]
  const versionAvailable = version !== undefined && data.buildNumbers.includes(version)
  const actions = (
    <div className="share-links__form-actions">
      <Button
        type="submit"
        variant="primary"
        leadingVisual={LinkIcon}
        disabled={disabled || !versionAvailable}
      >
        {data.submitLabel}
      </Button>
    </div>
  )
  return (
    <div className="share-links-form">
      <form
        action={action}
        method="post"
        onSubmit={onSubmit}
        aria-busy={busy}
        className="share-links__form"
      >
        {hiddenFields}

        <div className="share-links__form-row">
          <FormControl
            id={labelId}
            required
            disabled={fieldsDisabled}
            className="share-links__field"
          >
            <FormControl.Label>{data.labelLabel}</FormControl.Label>
            <TextInput
              ref={requiredLabelRef}
              aria-label={data.labelLabel}
              aria-invalid={Boolean(error)}
              name="share_link[label]"
              placeholder={data.labelPlaceholder}
              maxLength={data.labelMaximumBytes}
              value={label}
              onChange={onLabelChange}
              block
            />
            {error ? (
              <FormControl.Validation variant="error" className="share-links__validation">
                {error}
              </FormControl.Validation>
            ) : null}
          </FormControl>
          {error ? <HubVisuallyHidden role="alert">{error}</HubVisuallyHidden> : null}

          <div className="share-links__form-options">
            <FormControl
              id={versionId}
              required
              disabled={fieldsDisabled}
              className="share-links__field"
            >
              <FormControl.Label>Version</FormControl.Label>
              <Select
                aria-label="Version"
                name="share_link[build_number]"
                value={versionAvailable ? String(version) : ""}
                onChange={(event) => setChosenVersion(Number(event.target.value))}
                block
              >
                {!versionAvailable ? (
                  <Select.Option value="" disabled>
                    Choose a Build
                  </Select.Option>
                ) : null}
                {data.buildNumbers.map((number, index) => (
                  <Select.Option key={number} value={String(number)}>
                    {`Build ${number}${index === 0 ? " (latest)" : ""}`}
                  </Select.Option>
                ))}
              </Select>
            </FormControl>
            <FormControl id={expirationId} disabled={fieldsDisabled} className="share-links__field">
              <FormControl.Label>{data.expirationLabel}</FormControl.Label>
              <Select
                aria-label={data.expirationLabel}
                name="share_link[expiration]"
                defaultValue={
                  expiration === undefined
                    ? (data.expirationOptions.find((option) => option.value === "seven_days")
                        ?.value ?? data.expirationOptions[0]?.value)
                    : undefined
                }
                value={expiration}
                onChange={onExpirationChange}
                block
              >
                {data.expirationOptions.map((option) => (
                  <Select.Option key={option.value} value={option.value}>
                    {option.label}
                  </Select.Option>
                ))}
              </Select>
            </FormControl>
          </div>

          {data.password ? null : actions}
        </div>
        {data.password ? (
          <SharePasswordFields
            key={passwordDraftKey}
            password={data.password}
            disabled={fieldsDisabled}
          >
            {actions}
          </SharePasswordFields>
        ) : null}
      </form>
    </div>
  )
}
