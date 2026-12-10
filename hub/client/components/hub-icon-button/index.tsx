import { useId } from "react"
import type { ComponentPropsWithRef, ElementType } from "react"
import { IconButton } from "@primer/react"

import { HubVisuallyHidden } from "../hub-visually-hidden"

type CommonProps = {
  icon: ElementType
  "aria-label": string
  description?: string
  loading?: boolean
  size?: "small" | "medium"
  variant?: "default" | "invisible" | "danger"
}

type ButtonProps = CommonProps &
  Omit<ComponentPropsWithRef<"button">, keyof CommonProps | "children"> & {
    as?: "button"
    href?: never
  }

type LinkProps = CommonProps &
  Omit<ComponentPropsWithRef<"a">, keyof CommonProps | "children"> & {
    as: "a"
    href: string
  }

export function HubIconButton(props: ButtonProps | LinkProps) {
  const descriptionId = useId()
  const {
    as,
    href,
    ref,
    icon,
    description,
    loading = false,
    size = "medium",
    variant = "default",
    className,
    "aria-labelledby": labelledBy,
    ...elementProps
  } = props
  const classes = `hub-icon-button${size === "small" ? " hub-icon-button--small" : ""}${variant === "invisible" ? " hub-icon-button--invisible" : ""}${variant === "danger" ? " hub-icon-button--danger" : ""}${className ? ` ${className}` : ""}`
  const showDescription = Boolean(
    description &&
    elementProps.title === undefined &&
    !elementProps["aria-describedby"] &&
    !("disabled" in elementProps && elementProps.disabled),
  )
  const describedBy =
    [elementProps["aria-describedby"], description && !showDescription ? descriptionId : undefined]
      .filter(Boolean)
      .join(" ") || undefined
  const title =
    elementProps.title ??
    (showDescription ? undefined : (description ?? elementProps["aria-label"]))
  const label =
    description && !showDescription ? (
      <HubVisuallyHidden id={descriptionId}>{description}</HubVisuallyHidden>
    ) : null
  const busy = loading ? true : elementProps["aria-busy"]
  const commonProps = {
    icon,
    variant,
    size,
    loading,
    className: classes,
    description: showDescription ? description : undefined,
    unsafeDisableTooltip: !showDescription,
    "aria-busy": busy,
    "aria-describedby": describedBy,
    title,
  }
  const accessibleName = labelledBy
    ? { "aria-labelledby": labelledBy, "aria-label": undefined }
    : { "aria-label": props["aria-label"], "aria-labelledby": undefined }
  // Primer renders anchors, but its shared button props still type DOM event targets as buttons.
  const nativeProps = elementProps as ComponentPropsWithRef<"button">

  return (
    <>
      {as === "a" ? (
        <IconButton<"a">
          {...nativeProps}
          {...commonProps}
          {...accessibleName}
          ref={ref}
          as="a"
          href={href}
        />
      ) : (
        <IconButton
          {...nativeProps}
          {...commonProps}
          {...accessibleName}
          ref={ref}
          type={(elementProps as ComponentPropsWithRef<"button">).type ?? "button"}
        />
      )}
      {label}
    </>
  )
}
