import { useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { AlertIcon, CheckCircleFillIcon, StopIcon, XIcon } from "@primer/octicons-react"
import { Button, IconButton } from "@primer/react"

import { toastRegion } from "./toast-region"

import "./styles.css"

const statusIcons = {
  error: StopIcon,
  warning: AlertIcon,
  success: CheckCircleFillIcon,
}

export function HubToast({
  title,
  description,
  variant = "default",
  action,
}: {
  title: string
  description?: string
  variant?: "default" | keyof typeof statusIcons
  action?: { label: string; onClick: () => void; cancelLabel?: string }
}) {
  const region = useSyncExternalStore(
    toastRegion.subscribe,
    toastRegion.getSnapshot,
    toastRegion.getServerSnapshot,
  )
  const [dismissed, setDismissed] = useState(false)
  const [previousTitle, setPreviousTitle] = useState(title)

  // React retries this render before committing, so a new title is never briefly dismissed.
  if (title !== previousTitle) {
    setPreviousTitle(title)
    setDismissed(false)
  }

  const Icon = variant === "default" ? null : statusIcons[variant]

  return region && !dismissed
    ? createPortal(
        <div className="hub-toast" data-variant={variant}>
          <div className="hub-toast__content">
            <div
              className="hub-toast__message"
              role={variant === "error" || variant === "warning" ? "alert" : "status"}
              aria-atomic="true"
            >
              {Icon ? (
                <span className="hub-toast__icon" aria-hidden="true">
                  <Icon />
                </span>
              ) : null}
              <div>
                <div className="hub-toast__title">{title}</div>
                {description ? <div className="hub-toast__description">{description}</div> : null}
              </div>
            </div>
            {action ? (
              <div className="hub-toast__actions">
                <Button size="small" variant="invisible" onClick={() => setDismissed(true)}>
                  {action.cancelLabel ?? "Cancel"}
                </Button>
                <Button
                  size="small"
                  variant="primary"
                  onClick={() => {
                    action.onClick()
                    setDismissed(true)
                  }}
                >
                  {action.label}
                </Button>
              </div>
            ) : null}
          </div>
          {!action ? (
            <IconButton
              className="hub-toast__close"
              icon={XIcon}
              aria-label="Dismiss notification"
              variant="invisible"
              size="small"
              onClick={() => setDismissed(true)}
            />
          ) : null}
        </div>,
        region,
      )
    : null
}
