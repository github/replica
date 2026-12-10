import { Spinner } from "@primer/react"

type Props = {
  size?: "small" | "medium"
  className?: string
} & ({ label: string; decorative?: false } | { decorative: true; label?: never })

export function HubSpinner({ size = "medium", className, label }: Props) {
  const spinner = (
    <Spinner
      size={size}
      srText={null}
      className={`hub-spinner${className ? ` ${className}` : ""}`}
    />
  )

  return label ? (
    <span role="status" aria-label={label}>
      {spinner}
    </span>
  ) : (
    spinner
  )
}
