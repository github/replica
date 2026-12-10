import { CopyIcon, EyeClosedIcon, EyeIcon, SyncIcon } from "@primer/octicons-react"
import { FormControl, TextInput } from "@primer/react"
import { useId, useState } from "react"

import { useNativeRequired } from "@hooks/use-native-required"

import { HubIconButton } from "../hub-icon-button"
import { HubVisuallyHidden } from "../hub-visually-hidden"
import type { SharePasswordFieldProps } from "./types"
import "./styles.css"

/** A password input prefilled with a generated password that can be copied, shown or replaced. */
export function SharePasswordField({
  labels,
  name,
  required,
  minLength,
  disabled = false,
  generate,
  onValueChange,
}: SharePasswordFieldProps) {
  const id = useId()
  const requiredInputRef = useNativeRequired<HTMLInputElement>(required)
  const [value, setValue] = useState(generate)
  const [visible, setVisible] = useState(true)
  const [copyResult, setCopyResult] = useState<{
    value: string
    status: "copied" | "failed"
  } | null>(null)
  const status = copyResult?.value === value ? copyResult.status : null
  function change(next: string) {
    setValue(next)
    onValueChange?.(next)
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopyResult({ value, status: "copied" })
    } catch {
      setCopyResult({ value, status: "failed" })
    }
  }
  return (
    <FormControl id={id} required={required} disabled={disabled} className="share-password-field">
      <FormControl.Label>{labels.label}</FormControl.Label>
      <div className="share-password-field__control">
        {/* FormControl links only direct children, so this input links its label and hint itself. */}
        <TextInput
          ref={requiredInputRef}
          id={id}
          required={required}
          aria-describedby={`${id}-hint`}
          type={visible ? "text" : "password"}
          name={name}
          value={value}
          onChange={(event) => change(event.target.value)}
          autoComplete="new-password"
          spellCheck={false}
          minLength={minLength}
          maxLength={256}
          disabled={disabled}
          block
          className="share-password-field__input"
        />
        <HubIconButton
          icon={visible ? EyeClosedIcon : EyeIcon}
          aria-label={visible ? labels.hide : labels.show}
          variant="invisible"
          disabled={disabled}
          onClick={() => setVisible(!visible)}
        />
        <HubIconButton
          icon={CopyIcon}
          aria-label={status === "copied" ? labels.copied : labels.copy}
          variant="invisible"
          disabled={disabled || !value}
          onClick={() => void copy()}
        />
        <HubIconButton
          icon={SyncIcon}
          aria-label={labels.regenerate}
          variant="invisible"
          disabled={disabled}
          onClick={() => change(generate())}
        />
      </div>
      <FormControl.Caption id={`${id}-hint`}>{labels.hint}</FormControl.Caption>
      <HubVisuallyHidden aria-live="polite" aria-atomic="true">
        {status === "copied" ? labels.copied : ""}
      </HubVisuallyHidden>
      {status === "failed" ? (
        <span role="alert" className="share-password-field__error">
          {labels.copyError}
        </span>
      ) : null}
    </FormControl>
  )
}
