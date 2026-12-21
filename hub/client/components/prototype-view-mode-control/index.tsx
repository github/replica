import { AppsIcon, ListUnorderedIcon } from "@primer/octicons-react"
import { SegmentedControl } from "@primer/react"

import type { PrototypeViewMode } from "./types"

/** Switches the prototype collection between gallery and list layouts. */
export function PrototypeViewModeControl({
  ariaLabel,
  galleryLabel,
  listLabel,
  onChange,
  value,
}: {
  ariaLabel: string
  galleryLabel: string
  listLabel: string
  onChange: (value: PrototypeViewMode) => void
  value: PrototypeViewMode
}) {
  const options = [
    { value: "gallery", label: galleryLabel, icon: AppsIcon },
    { value: "list", label: listLabel, icon: ListUnorderedIcon },
  ] as const

  return (
    <SegmentedControl
      aria-label={ariaLabel}
      onChange={(index) => {
        const option = options[index]
        if (option) onChange(option.value)
      }}
    >
      {options.map((option) => (
        <SegmentedControl.IconButton
          key={option.value}
          icon={option.icon}
          aria-label={option.label}
          selected={value === option.value}
        />
      ))}
    </SegmentedControl>
  )
}
