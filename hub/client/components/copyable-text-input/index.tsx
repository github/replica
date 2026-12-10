import { CopyIcon } from "@primer/octicons-react"
import { TextInput } from "@primer/react"
import { useState } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { HubVisuallyHidden } from "@components/hub-visually-hidden"

import styles from "./styles.module.css"

type CopyableTextInputProps = {
  value: string
  label: string
  copyLabel: string
  copiedLabel: string
  copyErrorLabel: string
  copyValue?: string
  compact?: boolean
}

export function CopyableTextInput({
  value,
  label,
  copyLabel,
  copiedLabel,
  copyErrorLabel,
  copyValue = value,
  compact = false,
}: CopyableTextInputProps) {
  const [copyResult, setCopyResult] = useState<{
    value: string
    status: "copied" | "failed"
  } | null>(null)
  const status = copyResult?.value === copyValue ? copyResult.status : null
  const buttonLabel = status === "copied" ? copiedLabel : copyLabel

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyValue)
      setCopyResult({ value: copyValue, status: "copied" })
    } catch {
      setCopyResult({ value: copyValue, status: "failed" })
    }
  }

  return (
    <div className={styles.field}>
      <TextInput
        value={value}
        aria-label={label}
        readOnly
        block
        size={compact ? "small" : "medium"}
        className="copyable-text-input__input"
        trailingAction={
          <HubIconButton
            icon={CopyIcon}
            aria-label={buttonLabel}
            description={buttonLabel}
            variant="invisible"
            size="small"
            onClick={() => void copy()}
          />
        }
      />

      <HubVisuallyHidden aria-live="polite" aria-atomic="true">
        {status === "copied" ? copiedLabel : ""}
      </HubVisuallyHidden>

      {status === "failed" ? (
        <span role="alert" className={styles.error}>
          {copyErrorLabel}
        </span>
      ) : null}
    </div>
  )
}
