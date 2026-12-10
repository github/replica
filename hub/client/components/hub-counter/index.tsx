import type { ComponentPropsWithRef } from "react"
import { CounterLabel } from "@primer/react"

type Props = Omit<ComponentPropsWithRef<"span">, "children"> & {
  children: number | string
}

export function HubCounter({ children, className, ...props }: Props) {
  return (
    <CounterLabel {...props} className={`hub-counter${className ? ` ${className}` : ""}`}>
      {children}
    </CounterLabel>
  )
}
