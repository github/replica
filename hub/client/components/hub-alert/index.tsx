import type { HTMLAttributes, ReactNode } from "react"
import { XIcon } from "@primer/octicons-react"
import { Banner, IconButton } from "@primer/react"

type Props = Omit<HTMLAttributes<HTMLElement>, "title" | "children" | "role"> & {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  action?: ReactNode
  variant: "critical" | "warning" | "info" | "success"
  layout?: "compact"
  flush?: boolean
} & ({ onDismiss: () => void; dismissLabel: string } | { onDismiss?: never; dismissLabel?: never })

export function HubAlert({
  title,
  description,
  children,
  action,
  variant,
  layout,
  flush,
  onDismiss,
  dismissLabel,
  className,
  ...props
}: Props) {
  return (
    <Banner
      {...props}
      role={variant === "critical" || variant === "warning" ? "alert" : "status"}
      variant={variant}
      layout={layout}
      flush={flush}
      className={`hub-alert${className ? ` ${className}` : ""}`}
      primaryAction={action}
      secondaryAction={
        onDismiss && dismissLabel ? (
          <IconButton
            icon={XIcon}
            aria-label={dismissLabel}
            variant="invisible"
            size="small"
            onClick={onDismiss}
          />
        ) : undefined
      }
    >
      <Banner.Title className="hub-alert__title">{title}</Banner.Title>
      {description ? (
        <Banner.Description className="hub-alert__description">{description}</Banner.Description>
      ) : null}
      {children}
    </Banner>
  )
}
