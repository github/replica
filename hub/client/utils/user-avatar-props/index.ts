import type { SyntheticEvent } from "react"

export function getUserAvatarProps(src: string | null, className?: string) {
  const placeholderSrc = "/avatar-placeholder.svg"
  return {
    src: src || placeholderSrc,
    alt: "",
    className: `hub-user-avatar${className ? ` ${className}` : ""}`,
    onError: (event: SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget
      if (image.getAttribute("src") !== placeholderSrc) image.src = placeholderSrc
    },
  }
}
