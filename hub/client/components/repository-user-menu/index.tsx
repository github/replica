import { useRef } from "react"

import { DeviceDesktopIcon, MoonIcon, SignOutIcon, SunIcon } from "@primer/octicons-react"
import { ActionList, ActionMenu, Avatar, IconButton } from "@primer/react"

import { useOptionalHubTheme } from "@hooks/use-optional-hub-theme"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import "./styles.css"

/** Keeps repository workspace account actions behind the current user. */
export function RepositoryUserMenu({
  accountMenuLabel,
  collapsed = false,
  currentUser,
  darkThemeLabel,
  lightThemeLabel,
  signOutLabel,
  signOutPath,
  systemThemeLabel,
}: {
  accountMenuLabel: string
  collapsed?: boolean
  currentUser: {
    avatarUrl: string | null
    login: string
    name: string | null
    provider?: string
  }
  darkThemeLabel?: string
  lightThemeLabel?: string
  signOutLabel: string
  signOutPath: string
  systemThemeLabel?: string
}) {
  const signOutForm = useRef<HTMLFormElement>(null)
  const theme = useOptionalHubTheme()
  const themeOptions =
    theme && systemThemeLabel && lightThemeLabel && darkThemeLabel
      ? [
          { icon: DeviceDesktopIcon, label: systemThemeLabel, value: "auto" as const },
          { icon: SunIcon, label: lightThemeLabel, value: "light" as const },
          { icon: MoonIcon, label: darkThemeLabel, value: "dark" as const },
        ]
      : null
  const avatar = <Avatar {...getUserAvatarProps(currentUser.avatarUrl)} size={20} />
  const login =
    !currentUser.provider || currentUser.provider === "github"
      ? `@${currentUser.login}`
      : currentUser.name
        ? currentUser.login
        : null

  return (
    <>
      <div className={`repository-user-menu${collapsed ? " repository-user-menu--collapsed" : ""}`}>
        <ActionMenu>
          {collapsed ? (
            <ActionMenu.Anchor>
              <IconButton
                className="repository-user-menu__trigger"
                icon={() => avatar}
                variant="invisible"
                size="large"
                aria-label={accountMenuLabel}
              />
            </ActionMenu.Anchor>
          ) : (
            <ActionMenu.Button
              className="repository-user-menu__trigger"
              variant="invisible"
              size="large"
              block
              alignContent="start"
              aria-label={accountMenuLabel}
              leadingVisual={avatar}
            >
              <span className="repository-user-menu__identity">
                <span className="repository-user-menu__name">
                  {currentUser.name ?? currentUser.login}
                </span>
                {login ? <span className="repository-user-menu__login">{login}</span> : null}
              </span>
            </ActionMenu.Button>
          )}
          <ActionMenu.Overlay width="small" align="start">
            <ActionList>
              {themeOptions ? (
                <>
                  <ActionList.Group selectionVariant="single">
                    {themeOptions.map(({ icon: Icon, label, value }) => (
                      <ActionList.Item
                        key={value}
                        selected={theme?.colorMode === value}
                        onSelect={() => theme?.setColorMode(value)}
                      >
                        <ActionList.LeadingVisual>
                          <Icon />
                        </ActionList.LeadingVisual>
                        {label}
                      </ActionList.Item>
                    ))}
                  </ActionList.Group>
                  <ActionList.Divider />
                </>
              ) : null}
              <ActionList.Item onSelect={() => signOutForm.current?.requestSubmit()}>
                <ActionList.LeadingVisual>
                  <SignOutIcon />
                </ActionList.LeadingVisual>
                {signOutLabel}
              </ActionList.Item>
            </ActionList>
          </ActionMenu.Overlay>
        </ActionMenu>
      </div>

      <form ref={signOutForm} action={signOutPath} method="post" hidden>
        <input type="hidden" name="_method" value="delete" />
      </form>
    </>
  )
}
