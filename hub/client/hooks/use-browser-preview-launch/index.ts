import { useLayoutEffect, useRef, useState } from "react"

import { browserPreviewCopy } from "@utils/prototype-canvas/browser-en"
import { request } from "@utils/prototype-canvas-request"
import type { HubStatus } from "@utils/prototype-canvas/types"

import type { Props } from "./types"

export function useBrowserPreviewLaunch({
  token,
  prototypeUrl,
  previewUrl,
  address,
  status,
}: Props) {
  const [notice, setNotice] = useState("")
  const opening = useRef<AbortController | null>(null)
  const finishWaiting = useRef<((status: HubStatus | null) => void) | null>(null)
  useLayoutEffect(() => {
    if (status) finishWaiting.current?.(status)
  }, [status])
  useLayoutEffect(() => () => opening.current?.abort(), [token, prototypeUrl, previewUrl])

  async function open() {
    if (opening.current) return
    const controller = new AbortController()
    const { signal } = controller
    opening.current = controller
    setNotice("")
    try {
      const current =
        status ??
        (await new Promise<HubStatus | null>((resolve) => {
          const timer = window.setTimeout(() => {
            setNotice(browserPreviewCopy.titleTimeout)
            finish(null)
          }, 3_000)
          function abort() {
            finish(null)
          }
          function finish(next: HubStatus | null) {
            window.clearTimeout(timer)
            signal.removeEventListener("abort", abort)
            finishWaiting.current = null
            resolve(next)
          }
          finishWaiting.current = finish
          signal.addEventListener("abort", abort, { once: true })
        }))
      if (signal.aborted) return
      const title = current?.state === "connected" ? current.prototype?.name : undefined
      const name = typeof title === "string" ? title.replace(/\p{Cc}/gu, " ").trim() : ""
      await request("/api/prototype/open", token, {
        method: "POST",
        signal,
        body: JSON.stringify({
          url: address,
          // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Match the server name limit in Unicode code points.
          name: name && !/\p{Cs}/u.test(name) && [...name].length <= 255 ? name : undefined,
        }),
      })
    } catch (cause) {
      if (!signal.aborted) throw cause
    } finally {
      opening.current = null
    }
  }

  return { open, notice }
}
