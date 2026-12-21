import type { Locator, Page } from "playwright"

import type { createRecordedInteractions } from "../flows/create-recorded-interactions"
import { localCanvasRepository } from "./constants"

const connectLabel = "Connect to the Hub"

/** Approves the real connection in one tab. Without a recorder, this is a fixture setup step. */
export async function pairLocalCanvas(
  page: Page,
  canvasUrl: string,
  recording?: Pick<ReturnType<typeof createRecordedInteractions>, "click" | "step" | "pause"> & {
    checkpoint: (name: string, label: string) => Promise<void>
  },
) {
  const click = recording?.click ?? ((target: Locator) => target.click())
  await page.goto(canvasUrl)
  await recording?.step("Connect the local prototype to Hub")
  const dialog = page.getByRole("dialog", { name: connectLabel, exact: true })
  const connect = dialog.getByRole("button", { name: connectLabel, exact: true })
  await connect.waitFor()
  await recording?.pause()
  await click(connect)
  const approval = page.getByRole("region", { name: "Browser approval", exact: true })
  const approvalLink = approval.getByRole("link", { name: connectLabel, exact: true })
  await approvalLink.waitFor()
  const approvalUrl = await approvalLink.getAttribute("href")
  const code = await approval
    .getByRole("status")
    .filter({ hasText: /same code/ })
    .textContent()
  const userCode = code?.match(/\b[A-F0-9]{10}\b/)?.[0]
  if (!approvalUrl || !userCode)
    throw new Error("The canvas did not show a Hub approval link and code.")
  await recording?.checkpoint("canvas-code", "The canvas shows the connection code")

  // Follow the displayed link in this tab so both surfaces appear in the same recording.
  await recording?.step("Sign in and approve in Hub")
  await page.goto(approvalUrl)
  await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
  const confirmation = page.getByRole("heading", { name: "Connect Replica canvas", exact: true })
  await confirmation.waitFor()
  await page.getByText(userCode, { exact: true }).waitFor()
  await page.getByText(localCanvasRepository, { exact: true }).first().waitFor()
  await click(page.getByRole("button", { name: "Approve connection", exact: true }))
  await page
    .getByText("Connection approved. Return to Copilot to finish connecting.", { exact: true })
    .waitFor()
  await recording?.checkpoint(
    "hub-approved",
    "Hub confirms approval for the same code and repository",
  )
  await page.goto(canvasUrl)
  await page.getByRole("button", { name: "Hub", exact: true }).waitFor()
}
