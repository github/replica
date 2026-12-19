import type { ElementType, HTMLAttributes, MouseEventHandler, Ref } from "react"

import "./styles.css"

type RepositoryNavigationItemProps = {
  icon: ElementType
  label: string
  ariaLabel?: string
  ref?: Ref<HTMLAnchorElement & HTMLButtonElement>
} & Omit<HTMLAttributes<HTMLElement>, "onClick" | "children"> &
  (
    | {
        href: string
        selected?: boolean
        external?: boolean
        onClick?: MouseEventHandler<HTMLAnchorElement>
        expanded?: never
      }
    | {
        href?: never
        selected?: never
        external?: never
        onClick: () => void
        expanded: boolean
      }
  )

/** Renders a sidebar destination or a control with the same row treatment. Tooltips attach through its ref and handlers. */
export function RepositoryNavigationItem({
  ariaLabel,
  expanded,
  external = false,
  href,
  icon: Icon,
  label,
  onClick,
  selected = false,
  ref,
  ...elementProps
}: RepositoryNavigationItemProps) {
  const content = (
    <>
      <span className="repository-navigation-item__icon">
        <Icon size={16} />
      </span>
      <span className="repository-navigation-item__label">{label}</span>
    </>
  )

  return href !== undefined ? (
    <a
      {...elementProps}
      ref={ref}
      href={href}
      className="repository-navigation-item"
      data-active={selected ? "true" : undefined}
      aria-current={selected ? "page" : undefined}
      aria-label={ariaLabel}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      onClick={onClick}
    >
      {content}
    </a>
  ) : (
    <button
      {...elementProps}
      ref={ref}
      type="button"
      className="repository-navigation-item"
      aria-expanded={expanded}
      onClick={onClick}
    >
      {content}
    </button>
  )
}
