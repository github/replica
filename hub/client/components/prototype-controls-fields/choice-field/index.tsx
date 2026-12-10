import {
  ActionList,
  ActionMenu,
  Checkbox,
  CheckboxGroup,
  FormControl,
  Radio,
  RadioGroup,
  SegmentedControl,
} from "@primer/react"

import { HubVisuallyHidden } from "@components/hub-visually-hidden"
import type { Control } from "@utils/prototype-controls/controls.mjs"
import type { ControlFieldResult } from "@utils/prototype-controls-connection/types"

import { useControlDraft } from "../use-control-draft"
import styles from "../styles.module.css"

type ChoiceControl = Extract<
  Control,
  { type: "boolean" | "select" | "radio" | "segmented" | "checkboxGroup" }
>

export function ChoiceField({
  id,
  control,
  value,
  disabled,
  message,
  onCommit,
}: {
  id: string
  control: ChoiceControl
  value: unknown
  disabled: boolean
  message?: string
  onCommit: (value: unknown) => ControlFieldResult | Promise<ControlFieldResult>
}) {
  const field = useControlDraft(value, onCommit)
  if (control.type === "segmented") {
    const description =
      [message ? `${id}-caption` : undefined, field.error ? `${id}-validationMessage` : undefined]
        .filter(Boolean)
        .join(" ") || undefined
    return (
      <FormControl id={id} disabled={disabled} className={`controls-field ${styles.field}`}>
        <FormControl.Label as="span" id={`${id}-label`}>
          {control.label}
        </FormControl.Label>
        <SegmentedControl
          fullWidth
          aria-labelledby={`${id}-label`}
          aria-describedby={description}
          onChange={(index) => field.commit(control.options[index])}
        >
          {control.options.map((option) => (
            <SegmentedControl.Button
              key={option}
              selected={field.draft === option}
              disabled={disabled}
              aria-describedby={description}
            >
              {option}
            </SegmentedControl.Button>
          ))}
        </SegmentedControl>
        {message ? (
          <FormControl.Caption>
            <span role="status">{message}</span>
          </FormControl.Caption>
        ) : null}
        {field.error ? (
          <FormControl.Validation variant="error">
            <span role="status">{field.error}</span>
          </FormControl.Validation>
        ) : null}
      </FormControl>
    )
  }
  if (control.type === "select") {
    const description =
      [message ? `${id}-caption` : undefined, field.error ? `${id}-validationMessage` : undefined]
        .filter(Boolean)
        .join(" ") || undefined
    return (
      <FormControl id={id} disabled={disabled} className={`controls-field ${styles.field}`}>
        <FormControl.Label as="span" id={`${id}-label`}>
          {control.label}
        </FormControl.Label>
        <ActionMenu>
          <ActionMenu.Button
            id={`${id}-button`}
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-button`}
            aria-describedby={description}
          >
            {field.draft as string}
          </ActionMenu.Button>
          <ActionMenu.Overlay>
            <ActionList selectionVariant="single" aria-label={control.label}>
              {control.options.map((option) => (
                <ActionList.Item
                  key={option}
                  selected={field.draft === option}
                  onSelect={() => field.commit(option)}
                >
                  {option}
                </ActionList.Item>
              ))}
            </ActionList>
          </ActionMenu.Overlay>
        </ActionMenu>
        {message ? (
          <FormControl.Caption>
            <span role="status">{message}</span>
          </FormControl.Caption>
        ) : null}
        {field.error ? (
          <FormControl.Validation variant="error">
            <span role="status">{field.error}</span>
          </FormControl.Validation>
        ) : null}
      </FormControl>
    )
  }
  const boolean = control.type === "boolean"
  const multiple = control.type === "checkboxGroup"
  const Group = multiple || boolean ? CheckboxGroup : RadioGroup
  const Input = multiple || boolean ? Checkbox : Radio
  const options = boolean ? [control.label] : control.options
  return (
    <Group id={id} name={id} className={`controls-field ${styles.field}`} disabled={disabled}>
      <Group.Label visuallyHidden={boolean}>{control.label}</Group.Label>
      <div className={styles.options}>
        {options.map((option, index) => {
          const optionId = `${id}-${index}`
          const checked = boolean
            ? field.draft === true
            : multiple
              ? (field.draft as string[]).includes(option)
              : field.draft === option
          return (
            <FormControl key={option} id={optionId}>
              <Input
                name={id}
                value={option}
                checked={checked}
                aria-invalid={field.error ? true : undefined}
                onChange={(event) => {
                  const values = field.current() as string[]
                  field.commit(
                    boolean
                      ? event.target.checked
                      : multiple
                        ? event.target.checked
                          ? [...values, option]
                          : values.filter((item) => item !== option)
                        : option,
                  )
                }}
              />
              <FormControl.Label>{option}</FormControl.Label>
              {boolean && (message || field.error) ? (
                <FormControl.Caption>
                  {message ? <span role="status">{message}</span> : null}
                  {field.error ? (
                    <HubVisuallyHidden role="status">{field.error}</HubVisuallyHidden>
                  ) : null}
                </FormControl.Caption>
              ) : null}
            </FormControl>
          )
        })}
      </div>
      {message && !boolean ? (
        <Group.Caption>
          <span role="status">{message}</span>
        </Group.Caption>
      ) : null}
      {field.error ? (
        <Group.Validation variant="error">
          <span role="status">{field.error}</span>
        </Group.Validation>
      ) : null}
    </Group>
  )
}
