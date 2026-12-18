import { useEffect, useRef, useState } from "react"
import type { MouseEvent, PropsWithChildren, SubmitEvent } from "react"
import { useLocation, useNavigate, useNavigation, useRouteLoaderData } from "react-router"
import { Button } from "@primer/react-brand"

import { HubAlert } from "@components/hub-alert"
import { HubLoadingBar } from "@components/hub-loading-bar"

import type { WorkspaceResponse } from "../contracts/types"
import { prototypeAuthorPreference } from "../prototype-author-preference"

import "./styles.css"

export function HubNavigation({ children }: PropsWithChildren) {
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const viewerId = useRouteLoaderData<{ workspace: WorkspaceResponse } | null>(
    "routes/workspace/index",
  )?.workspace.viewer.id
  const content = useRef<HTMLDivElement>(null)
  const warning = useRef<HTMLDivElement>(null)
  const [blockedAction, setBlockedAction] = useState<string | null>(null)
  const [previousLocation, setPreviousLocation] = useState(location.key)

  if (location.key !== previousLocation) {
    setPreviousLocation(location.key)
    setBlockedAction(null)
  }

  useEffect(() => {
    const main =
      content.current?.querySelector<HTMLElement>(".hub-route-feedback") ??
      content.current?.querySelector("main")
    if (main instanceof HTMLElement) {
      main.tabIndex = -1
      main.focus({ preventScroll: true })
    }
  }, [location.pathname])

  useEffect(() => {
    if (blockedAction) warning.current?.focus()
  }, [blockedAction])

  function navigateLink(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    const anchor = event.target instanceof Element ? event.target.closest("a") : null
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      (anchor.target && anchor.target !== "_self") ||
      anchor.hasAttribute("download") ||
      anchor.relList.contains("external")
    )
      return
    const href = anchor.getAttribute("href")
    if (!href || href.startsWith("#")) return
    const current = new URL(
      `${location.pathname}${location.search}${location.hash}`,
      window.location.origin,
    )
    if (!URL.canParse(href, current)) {
      event.preventDefault()
      setBlockedAction("This link has an invalid address.")
      return
    }
    const destination = new URL(href, current)
    if (
      destination.origin !== current.origin ||
      !["http:", "https:"].includes(destination.protocol) ||
      /^\/(?:api(?:\/|$)|assets\/)/.test(destination.pathname)
    )
      return
    event.preventDefault()
    const repositoryId = /^\/repositories\/([^/]+)\/?$/.exec(current.pathname)?.[1]
    const sameSavedPrototypeListing =
      viewerId !== undefined &&
      repositoryId !== undefined &&
      current.searchParams.size === 1 &&
      current.searchParams.has("author") &&
      destination.pathname === current.pathname &&
      !destination.search &&
      destination.hash === current.hash &&
      prototypeAuthorPreference(viewerId, decodeURIComponent(repositoryId)).read() ===
        current.searchParams.get("author")
    if (
      navigation.state === "idle" &&
      anchor.getAttribute("aria-current") === "page" &&
      (destination.href === current.href || sameSavedPrototypeListing)
    ) {
      return
    }
    void navigate(`${destination.pathname}${destination.search}${destination.hash}`)
  }

  function blockLegacySubmission(event: SubmitEvent<HTMLDivElement>) {
    if (event.defaultPrevented || !(event.target instanceof HTMLFormElement)) return
    const submitter = event.nativeEvent.submitter
    const method = (submitter?.getAttribute("formmethod") ?? event.target.method).toLowerCase()
    if (method === "dialog") return
    const destination = new URL(
      submitter?.getAttribute("formaction") ?? event.target.action,
      document.baseURI,
    )
    const opensPrivatePrototype =
      (submitter?.getAttribute("formtarget") ?? event.target.target) === "_blank" &&
      /^\/api\/private-preview\/launch\/[1-9][0-9]{0,18}\/[1-9][0-9]{0,18}$/.test(
        destination.pathname,
      ) &&
      !destination.search &&
      !destination.hash
    if (
      method === "post" &&
      destination.origin === window.location.origin &&
      (opensPrivatePrototype ||
        [
          "/api/auth/github/start",
          "/api/auth/github/admin-enrollment/start",
          "/api/auth/entra/start",
          "/api/auth/entra/admin-enrollment/start",
          "/api/auth/local/start",
          "/api/auth/session/sign-out",
        ].includes(destination.pathname))
    )
      return
    if (method === "get") {
      if (destination.origin !== window.location.origin || destination.pathname.startsWith("/api/"))
        return
      event.preventDefault()
      const fields = new FormData(event.target, event.nativeEvent.submitter)
      const query = new URLSearchParams()
      for (const [name, value] of fields) {
        if (typeof value !== "string") {
          setBlockedAction("This filter form cannot submit files.")
          return
        }
        query.append(name, value)
      }
      destination.search = query.toString()
      void navigate(`${destination.pathname}${destination.search}${destination.hash}`)
      return
    }
    event.preventDefault()
    setBlockedAction("This action is unavailable. No changes were saved.")
  }

  return (
    <div
      className="hub-application"
      ref={content}
      onClick={navigateLink}
      onSubmit={blockLegacySubmission}
      aria-busy={navigation.state !== "idle"}
    >
      {navigation.state !== "idle" ? <HubLoadingBar /> : null}
      {blockedAction ? (
        <div className="hub-action-warning" ref={warning} tabIndex={-1}>
          <HubAlert
            title={blockedAction}
            variant="warning"
            action={
              <Button variant="subtle" size="small" onClick={() => setBlockedAction(null)}>
                Dismiss
              </Button>
            }
          />
        </div>
      ) : null}
      {children}
    </div>
  )
}
