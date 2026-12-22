export interface AvatarProps {
  name: string
  /** A CSS color. The initials are white, so use a dark color. */
  color?: string
  /** People are round and apps are rounded squares. */
  shape?: "circle" | "square"
  size?: number
}
