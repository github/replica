import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiContractError } from "@application/hub/requests/api-contract-error"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { continueAdministratorAuthorization } from "@application/hub/requests/continue-administrator-authorization"
import { getCurrentHubSession } from "@application/hub/requests/get-current-hub-session"
import { WorkspaceCompletionContext } from "@application/hub/workspace-completion-context"

import SettingsAdministratorAuthorization from "."

vi.mock("react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@application/hub/use-administration-navigation", () => ({
  useAdministrationNavigation: () => ({ repository: null }),
}))
vi.mock("@application/hub/requests/continue-administrator-authorization", () => ({
  continueAdministratorAuthorization: vi.fn(),
}))
vi.mock("@application/hub/requests/get-current-hub-session", () => ({
  getCurrentHubSession: vi.fn(),
}))
vi.mock("@pages/fresh-authorization-page", () => ({
  FreshAuthorizationPage: ({
    data,
    error,
  }: {
    data: { submitPath: string }
    error: string | null
  }) => (
    <form action={data.submitPath} aria-label="Role change">
      {error && <p role="alert">{error}</p>}
      <button type="submit">Continue</button>
    </form>
  ),
}))

afterEach(() => {
  vi.resetAllMocks()
})

function renderAuthorization() {
  const complete = vi.fn()
  const loaderData = {
    authorizationId: "00000000-0000-4000-8000-000000000001",
    authorization: { operation: "REMOVE_ADMINISTRATOR", targets: [] },
    page: { submitPath: window.location.href },
    viewerId: "viewer",
  } as unknown as Parameters<typeof SettingsAdministratorAuthorization>[0]["loaderData"]
  render(
    <WorkspaceCompletionContext.Provider value={complete}>
      <SettingsAdministratorAuthorization loaderData={loaderData} />
    </WorkspaceCompletionContext.Provider>,
  )
  fireEvent.submit(screen.getByRole("form", { name: "Role change" }))
  return complete
}

describe("SettingsAdministratorAuthorization", () => {
  it("reports an ended session only when Hub says the session ended", async () => {
    vi.mocked(continueAdministratorAuthorization).mockResolvedValue(undefined as never)
    vi.mocked(getCurrentHubSession).mockRejectedValue(
      new ApiRequestError(401, "Sign in to continue."),
    )

    const complete = renderAuthorization()

    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce())
  })

  it("keeps an unrecognized 401 as an unconfirmed role change", async () => {
    vi.mocked(continueAdministratorAuthorization).mockResolvedValue(undefined as never)
    vi.mocked(getCurrentHubSession).mockRejectedValue(
      new ApiContractError("The API returned invalid JSON.", 401),
    )

    const complete = renderAuthorization()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The API response was invalid. The role change could not be confirmed.",
    )
    expect(complete).not.toHaveBeenCalled()
  })
})
