import type { IconProps } from "./types"

/** Simple outline shapes drawn for this starter on a 24px grid. */
const shapes = {
  activity: (
    <>
      <path d="M6 10a6 6 0 0 1 12 0c0 4.5 2 5.5 2 6.5H4c0-1 2-2 2-6.5Z" />
      <path d="M10 19.5a2 2 0 0 0 4 0" />
    </>
  ),
  chat: <path d="M4 5.5h16v11H10.5L6.5 20v-3.5H4Z" />,
  teams: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c0-3.2 2.4-5.5 5.5-5.5s5.5 2.3 5.5 5.5Z" />
      <path d="M15.5 5.3a3 3 0 0 1 0 5.4M17 13.8c2 .5 3.5 2.2 3.5 5.2" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </>
  ),
  calls: (
    <path d="M6.5 4.5h3l1.5 4-2 1.3a10 10 0 0 0 5.2 5.2l1.3-2 4 1.5v3a1.5 1.5 0 0 1-1.5 1.5C10.7 19 5 13.3 5 6a1.5 1.5 0 0 1 1.5-1.5Z" />
  ),
  files: (
    <>
      <path d="M6 3.5h8l4 4v13H6Z" />
      <path d="M14 3.5v4h4" />
    </>
  ),
  more: (
    <>
      <circle cx="6" cy="12" r="1.25" fill="currentColor" />
      <circle cx="12" cy="12" r="1.25" fill="currentColor" />
      <circle cx="18" cy="12" r="1.25" fill="currentColor" />
    </>
  ),
  apps: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m15.5 15.5 4.5 4.5" />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  send: <path d="M4 4.5 20 12 4 19.5l3-7.5ZM7 12h8" />,
  compose: <path d="M4 20h4L19 9l-4-4L4 16ZM13 7l4 4" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  eyeOff: (
    <>
      <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="m4 4 16 16" />
    </>
  ),
  hash: <path d="m9.5 4-2 16M16.5 4l-2 16M4 9h16M3.5 15h16" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  person: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-3.6 3-6 7-6s7 2.4 7 6Z" />
    </>
  ),
} as const

export function Icon({ name, size = 20 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  )
}
