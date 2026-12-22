import type { ReactNode } from "react"

import type { IconProps } from "./types"

function createIcon(paths: ReactNode) {
  return function Icon({ size = 16, className }: IconProps) {
    return (
      <svg
        aria-hidden="true"
        className={className}
        fill="none"
        focusable="false"
        height={size}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
        viewBox="0 0 20 20"
        width={size}
      >
        {paths}
      </svg>
    )
  }
}

export const HashIcon = createIcon(
  <>
    <path d="M7.5 3 6 17" />
    <path d="M14 3l-1.5 14" />
    <path d="M3.5 7.5h13" />
    <path d="M3 12.5h13" />
  </>,
)

export const PlusIcon = createIcon(<path d="M10 4v12M4 10h12" />)

export const EyeIcon = createIcon(
  <>
    <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z" />
    <circle cx="10" cy="10" r="2.5" />
  </>,
)

export const CloseIcon = createIcon(<path d="m5 5 10 10M15 5 5 15" />)

export const CheckIcon = createIcon(<path d="m4.5 10.5 3.5 3.5 7.5-8" />)

export const SearchIcon = createIcon(
  <>
    <circle cx="9" cy="9" r="5" />
    <path d="m13 13 3.5 3.5" />
  </>,
)

export const HomeIcon = createIcon(
  <>
    <path d="M3.5 9.5 10 4l6.5 5.5" />
    <path d="M5 8.5V16h10V8.5" />
  </>,
)

export const MessageIcon = createIcon(
  <path d="M4 4.5h12a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Z" />,
)

export const BellIcon = createIcon(
  <>
    <path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 2h-13L5 14Z" />
    <path d="M8.5 17.5h3" />
  </>,
)

export const AppsIcon = createIcon(
  <>
    <rect height="5" rx="1" width="5" x="3.5" y="3.5" />
    <rect height="5" rx="1" width="5" x="11.5" y="3.5" />
    <rect height="5" rx="1" width="5" x="3.5" y="11.5" />
    <rect height="5" rx="1" width="5" x="11.5" y="11.5" />
  </>,
)

export const ChevronDownIcon = createIcon(<path d="m5 8 5 5 5-5" />)

export const BoldIcon = createIcon(
  <path d="M6 4h4.5a2.5 2.5 0 0 1 0 5H6zM6 9h5.2a2.5 2.5 0 0 1 0 5H6z" />,
)

export const ItalicIcon = createIcon(<path d="M8 4h6M6 16h6M11.5 4 8.5 16" />)

export const ListIcon = createIcon(
  <>
    <path d="M8 5.5h8M8 10h8M8 14.5h8" />
    <circle cx="4.5" cy="5.5" fill="currentColor" r="0.8" />
    <circle cx="4.5" cy="10" fill="currentColor" r="0.8" />
    <circle cx="4.5" cy="14.5" fill="currentColor" r="0.8" />
  </>,
)

export const SendIcon = createIcon(<path d="M3.5 4.5 16.5 10l-13 5.5 2-5.5-2-5.5ZM5.5 10h6" />)

export const SmileIcon = createIcon(
  <>
    <circle cx="10" cy="10" r="6.5" />
    <path d="M7.5 11.5a3 3 0 0 0 5 0" />
    <circle cx="7.8" cy="8.3" fill="currentColor" r="0.7" />
    <circle cx="12.2" cy="8.3" fill="currentColor" r="0.7" />
  </>,
)
