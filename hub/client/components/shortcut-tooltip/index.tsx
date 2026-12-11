import { Tooltip, VisuallyHidden, useMergedRefs } from "@primer/react"
import { cloneElement, isValidElement, useId, type ComponentProps, type Ref } from "react"

export function ShortcutTooltip({
  shortcut,
  children,
  text,
  ...props
}: ComponentProps<typeof Tooltip> & { shortcut?: string }) {
  const descriptionId = useId()
  const child = isValidElement<{
    disabled?: boolean
    title?: string
    "aria-describedby"?: string
    ref?: Ref<HTMLElement>
  }>(children)
    ? children
    : undefined
  const mergedRef = useMergedRefs(props.ref, child?.props.ref)
  if (child?.props.disabled) {
    return (
      <>
        {cloneElement(child, {
          ref: mergedRef,
          title: text,
          "aria-describedby": [child.props["aria-describedby"], descriptionId]
            .filter(Boolean)
            .join(" "),
        })}
        <VisuallyHidden id={descriptionId}>
          {text}
          {shortcut ? ` (${shortcut})` : ""}
        </VisuallyHidden>
      </>
    )
  }
  return (
    <Tooltip {...props} text={text} keybindingHint={shortcut}>
      {children}
    </Tooltip>
  )
}
