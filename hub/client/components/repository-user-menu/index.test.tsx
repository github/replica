import type { PropsWithChildren } from "react"

import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { RepositoryUserMenu } from "."

const data = {
  accountMenuLabel: "Account menu for @octocat",
  currentUser: { avatarUrl: null, login: "octocat", name: "The Octocat" },
  darkThemeLabel: "Dark",
  lightThemeLabel: "Light",
  signOutLabel: "Sign out",
  signOutPath: "/sign_out",
  systemThemeLabel: "System",
}

function ThemeWrapper({ children }: PropsWithChildren) {
  return <HubThemeProvider colorMode="light">{children}</HubThemeProvider>
}

describe("RepositoryUserMenu()", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  })

  it("shows the account identity and opens the sign-out menu when expanded", () => {
    render(<RepositoryUserMenu {...data} />, { wrapper: ThemeWrapper })

    expect(screen.getByText("The Octocat")).toBeVisible()
    expect(screen.getByText("@octocat")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: data.accountMenuLabel }))
    expect(screen.getByRole("menuitem", { name: data.signOutLabel })).toBeInTheDocument()
  })

  it("keeps the avatar-only trigger labelled when collapsed", () => {
    render(<RepositoryUserMenu {...data} collapsed />, { wrapper: ThemeWrapper })

    expect(screen.queryByText("The Octocat")).toBeNull()
    const trigger = screen.getByRole("button", { name: data.accountMenuLabel })
    expect(trigger.querySelector("img")).toHaveAttribute("src", "/avatar-placeholder.svg")
    fireEvent.click(trigger)
    expect(screen.getByRole("menuitem", { name: data.signOutLabel })).toBeInTheDocument()
  })

  it("uses the supplied avatar and falls back when the image fails", () => {
    render(
      <RepositoryUserMenu
        {...data}
        currentUser={{ ...data.currentUser, avatarUrl: "/avatar.png" }}
      />,
      { wrapper: ThemeWrapper },
    )

    const avatar = screen.getByRole("button", { name: data.accountMenuLabel }).querySelector("img")
    expect(avatar).toHaveAttribute("src", "/avatar.png")
    fireEvent.error(avatar!)
    expect(avatar).toHaveAttribute("src", "/avatar-placeholder.svg")
  })

  it.each(["{Enter}", " "])("submits sign-out once with %s", async (key) => {
    const user = userEvent.setup()
    const requestSubmit = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => {})
    render(<RepositoryUserMenu {...data} />, { wrapper: ThemeWrapper })

    await user.click(screen.getByRole("button", { name: data.accountMenuLabel }))
    screen.getByRole("menuitem", { name: data.signOutLabel }).focus()
    await user.keyboard(key)
    await waitFor(() => expect(requestSubmit).toHaveBeenCalledOnce())
  })

  it("selects system, light, and dark theme modes", async () => {
    const user = userEvent.setup()
    render(<RepositoryUserMenu {...data} />, { wrapper: ThemeWrapper })

    const trigger = screen.getByRole("button", { name: data.accountMenuLabel })
    await user.click(trigger)
    expect(screen.getByRole("menuitemradio", { name: data.lightThemeLabel })).toHaveAttribute(
      "aria-checked",
      "true",
    )
    await user.click(screen.getByRole("menuitemradio", { name: data.darkThemeLabel }))
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")

    await user.click(trigger)
    expect(screen.getByRole("menuitemradio", { name: data.darkThemeLabel })).toHaveAttribute(
      "aria-checked",
      "true",
    )
    await user.click(screen.getByRole("menuitemradio", { name: data.systemThemeLabel }))
    await user.click(trigger)
    expect(screen.getByRole("menuitemradio", { name: data.systemThemeLabel })).toHaveAttribute(
      "aria-checked",
      "true",
    )
  })
})
