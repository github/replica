export type IconName =
  | "activity"
  | "chat"
  | "teams"
  | "calendar"
  | "calls"
  | "files"
  | "more"
  | "apps"
  | "search"
  | "chevronDown"
  | "chevronRight"
  | "send"
  | "compose"
  | "close"
  | "eyeOff"
  | "hash"
  | "person"
  | "check"

export interface IconProps {
  name: IconName
  /** Width and height in pixels. */
  size?: number
}
