import { XIcon } from "@primer/octicons-react"
import { Heading, IconButton, VisuallyHidden } from "@primer/react"
import { useId } from "react"

import type { HubSidebarProps } from "./types"
import styles from "./styles.module.css"

export function HubSidebar({
  title,
  label = title,
  open,
  closeLabel,
  closeDisabled = false,
  closeShortcut,
  closeRef,
  onClose,
  headerAccessory,
  className,
  contentClassName,
  children,
}: HubSidebarProps) {
  const closeDescriptionId = useId()
  return (
    <aside
      className={`${styles.sidebar}${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-hidden={!open}
      data-open={open}
      inert={!open}
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          <Heading as="h2" variant="small">
            {title}
          </Heading>
          {headerAccessory}
        </div>
        <IconButton
          ref={closeRef}
          icon={XIcon}
          aria-label={closeLabel}
          aria-keyshortcuts={closeShortcut}
          title={closeLabel}
          aria-describedby={closeDescriptionId}
          unsafeDisableTooltip
          variant="invisible"
          size="small"
          className="hub-sidebar__close"
          disabled={closeDisabled}
          onClick={onClose}
        />
        <VisuallyHidden id={closeDescriptionId}>{closeLabel}</VisuallyHidden>
      </header>
      <div className={`${styles.content}${contentClassName ? ` ${contentClassName}` : ""}`}>
        {children}
      </div>
    </aside>
  )
}
