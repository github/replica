import { CopyIcon } from "@primer/octicons-react"
import { IconButton, TextInput, VisuallyHidden } from "@primer/react"
import { useState } from "react"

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
          <IconButton
            icon={CopyIcon}
            aria-label={buttonLabel}
            description={buttonLabel}
            variant="invisible"
            size="small"
            onClick={() => void copy()}
          />
        }
      />

      <VisuallyHidden aria-live="polite" aria-atomic="true">
        {status === "copied" ? copiedLabel : ""}
      </VisuallyHidden>

      {status === "failed" ? (
        <span role="alert" className={styles.error}>
          {copyErrorLabel}
        </span>
      ) : null}
    </div>
  )
}
