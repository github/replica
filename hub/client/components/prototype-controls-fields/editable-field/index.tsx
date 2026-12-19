import { FormControl, Textarea, TextInput } from "@primer/react"
import { useState, type ChangeEvent } from "react"

import { valueIssue, type Control } from "@utils/prototype-controls/controls.mjs"
import type { ControlFieldResult } from "@utils/prototype-controls-connection/types"

import { useControlDraft } from "../use-control-draft"
import { numericInputWidth } from "../numeric-input-width"
import styles from "../styles.module.css"

type EditableControl = Extract<
  Control,
  { type: "text" | "textarea" | "number" | "slider" | "color" }
>

export function EditableField({
  id,
  control,
  value,
  disabled,
  message,
  onCommit,
}: {
  id: string
  control: EditableControl
  value: unknown
  disabled: boolean
  message?: string
  onCommit: (value: unknown) => ControlFieldResult | Promise<ControlFieldResult>
}) {
  const field = useControlDraft(value, onCommit)
  const [issue, setIssue] = useState<string | null>(null)
  function change(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const raw = event.target.value
    const next =
      control.type === "number" || control.type === "slider"
        ? raw === ""
          ? NaN
          : Number(raw)
        : raw
    const error = valueIssue(control, next)
    setIssue(error)
    // Drafts allow intermediate empty/short input; only valid values cross the frame.
    if (error) field.stage(raw)
    else field.commit(raw, next)
  }
  const error = issue || field.error
  const numeric = control.type === "number" || control.type === "slider"
  const description =
    [message ? `${id}-caption` : undefined, error ? `${id}-validationMessage` : undefined]
      .filter(Boolean)
      .join(" ") || undefined
  const common = {
    value: String(field.draft),
    onChange: change,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": description,
    onBlur: () => {
      if (!issue) return
      field.reset()
      setIssue(null)
    },
  }
  let input
  if (control.type === "textarea") input = <Textarea {...common} block rows={2} resize="vertical" />
  else if (control.type === "slider")
    input = (
      <input
        {...common}
        id={id}
        disabled={disabled}
        className={`controls-native-slider ${styles.slider}`}
        type="range"
        min={control.min}
        max={control.max}
        step={control.step ?? 1}
      />
    )
  else if (numeric)
    input = (
      <TextInput
        {...common}
        className={styles.number}
        type="number"
        min={control.min}
        max={control.max}
        step={control.step ?? 1}
        validationStatus={error ? "error" : undefined}
        style={{ width: numericInputWidth(control) }}
      />
    )
  else if (control.type === "color")
    input = <input {...common} id={id} disabled={disabled} type="color" />
  else input = <TextInput {...common} block type="text" />
  return (
    <FormControl id={id} disabled={disabled} className={`controls-field ${styles.field}`}>
      <FormControl.Label
        htmlFor={id}
        className={control.type === "slider" ? styles.sliderLabel : undefined}
      >
        {control.label}
        {control.type === "slider" ? (
          // The native slider already announces its value, so this readout is visual only.
          <span aria-hidden="true" className={styles.sliderValue}>
            {String(field.draft)}
          </span>
        ) : null}
      </FormControl.Label>
      {input}
      {message ? (
        <FormControl.Caption>
          <span role="status">{message}</span>
        </FormControl.Caption>
      ) : null}
      {error ? (
        <FormControl.Validation variant="error">
          <span role="status">{error}</span>
        </FormControl.Validation>
      ) : null}
    </FormControl>
  )
}
