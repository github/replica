import { useCallback, useId, type ComponentProps } from "react"
import { ToggleSwitch, VisuallyHidden, useMergedRefs } from "@primer/react"

type Props = Omit<
  ComponentProps<typeof ToggleSwitch>,
  "aria-labelledby" | "checked" | "defaultChecked" | "onChange" | "children"
> & {
  checked: boolean
  onChange: (checked: boolean) => void
} & (
    | { "aria-label": string; "aria-labelledby"?: string }
    | { "aria-labelledby": string; "aria-label"?: string }
  )

export function HubSwitch({
  "aria-label": label,
  "aria-labelledby": labelledBy,
  "aria-disabled": ariaDisabled,
  disabled,
  id,
  ref,
  ...props
}: Props) {
  const labelId = useId()
  const attachButton = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return
      // ToggleSwitch puts its id on a wrapper; external labels must target the actual control.
      if (id) button.id = id
      else button.removeAttribute("id")
    },
    [id],
  )
  const switchRef = useMergedRefs(ref, attachButton)

  return (
    <>
      {label ? <VisuallyHidden id={labelId}>{label}</VisuallyHidden> : null}
      <ToggleSwitch
        {...props}
        ref={switchRef}
        aria-labelledby={label ? labelId : (labelledBy ?? labelId)}
        disabled={disabled || ariaDisabled === true || ariaDisabled === "true"}
      />
    </>
  )
}
