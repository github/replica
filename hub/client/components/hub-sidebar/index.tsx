import { XIcon } from "@primer/octicons-react"
import { Heading, IconButton } from "@primer/react"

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
          description={closeDisabled ? undefined : closeLabel}
          keybindingHint={closeDisabled ? undefined : closeShortcut}
          // Disabled buttons cannot show tooltips, so keep a native title instead.
          title={closeDisabled ? closeLabel : undefined}
          unsafeDisableTooltip={closeDisabled}
          variant="invisible"
          size="small"
          className="hub-sidebar__close"
          disabled={closeDisabled}
          onClick={onClose}
        />
      </header>
      <div className={`${styles.content}${contentClassName ? ` ${contentClassName}` : ""}`}>
        {children}
      </div>
    </aside>
  )
}
