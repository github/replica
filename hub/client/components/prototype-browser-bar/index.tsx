import {
  ArrowLeftIcon,
  ArrowRightIcon,
  LinkExternalIcon,
  MoonIcon,
  SunIcon,
  SyncIcon,
} from "@primer/octicons-react"
import { useState, useSyncExternalStore, type Ref, type SubmitEvent } from "react"
import { IconButton, SegmentedControl, TextInput } from "@primer/react"
import { ThemeProvider } from "@primer/react/next"

import { browserDisconnected, copy } from "@utils/prototype-canvas/en"

import "./styles.css"

type Navigation = {
  address: string
  addressRef?: Ref<HTMLInputElement>
  canGoBack: boolean
  canGoForward: boolean
  onBack: () => void
  onForward: () => void
  onNavigate: (url: string) => void
  onOpenTab: () => Promise<void>
  onReload: () => void
}
type Props = Partial<Navigation> & {
  appearance: "light" | "dark"
  onAppearanceChange: (appearance: "light" | "dark") => void
}

function subscribeToSystemTheme(onChange: () => void) {
  const preference = window.matchMedia("(prefers-color-scheme: dark)")
  preference.addEventListener("change", onChange)
  return () => preference.removeEventListener("change", onChange)
}

function systemIsDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
}

export function BrowserBar({
  address,
  addressRef,
  canGoBack,
  canGoForward,
  appearance,
  onAppearanceChange,
  onBack,
  onForward,
  onNavigate,
  onOpenTab,
  onReload,
}: Props) {
  const [edit, setEdit] = useState<{ address: string; value: string; error: string } | null>(null)
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, systemIsDark, () => false)
  const activeEdit = edit?.address === address ? edit : null
  const draft = activeEdit?.value ?? address ?? ""
  const error = activeEdit?.error ?? ""

  function navigate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!address || !onNavigate) return
    try {
      const url = new URL(draft.trim(), address)
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.origin !== new URL(address).origin ||
        url.username ||
        url.password
      ) {
        setEdit({ address, value: draft, error: copy.browserAddressOrigin })
        return
      }
      setEdit(null)
      onNavigate(url.href)
    } catch {
      setEdit({ address, value: draft, error: copy.browserAddressInvalid })
    }
  }

  return (
    <ThemeProvider colorMode={systemDark ? "dark" : "light"}>
      <nav className="canvas-browser-bar" aria-label={copy.browserNavigation}>
        <div className="canvas-browser-bar__navigation">
          <IconButton
            type="button"
            aria-label={copy.browserBack}
            disabled={!canGoBack || !onBack}
            onClick={onBack}
            icon={ArrowLeftIcon}
            size="small"
            variant="invisible"
          />
          <IconButton
            type="button"
            aria-label={copy.browserForward}
            disabled={!canGoForward || !onForward}
            onClick={onForward}
            icon={ArrowRightIcon}
            size="small"
            variant="invisible"
          />
          <IconButton
            type="button"
            aria-label={copy.browserReload}
            disabled={!address || !onReload}
            onClick={onReload}
            icon={SyncIcon}
            size="small"
            variant="invisible"
          />
        </div>

        <form className="canvas-browser-bar__address" onSubmit={navigate}>
          <TextInput
            block
            size="small"
            ref={addressRef}
            aria-label={copy.browserAddress}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "canvas-browser-address-error" : undefined}
            spellCheck={false}
            value={draft}
            disabled={!address || !onNavigate}
            placeholder={address ? undefined : browserDisconnected}
            onChange={(event) => {
              if (address) setEdit({ address, value: event.target.value, error: "" })
            }}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setEdit(null)
                event.currentTarget.blur()
              }
            }}
          />
          {error ? (
            <span
              id="canvas-browser-address-error"
              className="canvas-browser-bar__error"
              role="alert"
            >
              {error}
            </span>
          ) : null}
        </form>

        <div className="canvas-browser-bar__tools">
          <IconButton
            type="button"
            aria-label={copy.browserOpenTab}
            title={copy.browserOpenTab}
            disabled={!address || !onOpenTab}
            onClick={() => {
              if (!address || !onOpenTab) return
              void onOpenTab().catch((cause: unknown) => {
                setEdit({
                  address,
                  value: draft,
                  error: cause instanceof Error ? cause.message : String(cause),
                })
              })
            }}
            icon={LinkExternalIcon}
            size="small"
            variant="invisible"
          />
          <SegmentedControl
            size="small"
            aria-label={copy.browserAppearance}
            onChange={(index) => onAppearanceChange(index === 0 ? "light" : "dark")}
          >
            <SegmentedControl.IconButton
              type="button"
              aria-label={copy.browserLight}
              aria-pressed={appearance === "light"}
              selected={appearance === "light"}
              icon={SunIcon}
            />
            <SegmentedControl.IconButton
              type="button"
              aria-label={copy.browserDark}
              aria-pressed={appearance === "dark"}
              selected={appearance === "dark"}
              icon={MoonIcon}
            />
          </SegmentedControl>
        </div>
      </nav>
    </ThemeProvider>
  )
}
