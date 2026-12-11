import type { ComponentPropsWithRef } from "react"
import { VisuallyHidden } from "@primer/react"

export function HubVisuallyHidden({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <VisuallyHidden {...props} className={className} />
}
