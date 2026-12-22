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
  { approvalInSeparateTab = false }: { approvalInSeparateTab?: boolean } = {},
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

  // Keep the canvas visible in recordings while Hub handles its full-page approval flow.
  const approvalPage = approvalInSeparateTab ? await page.context().newPage() : page
  async function approveClick(target: Locator) {
    if (approvalPage === page) await click(target)
    else await target.click()
  }
  await recording?.step("Approve the connection in Hub's browser tab")
  try {
    await approvalPage.goto(approvalUrl)
    await approveClick(
      approvalPage.getByRole("button", { name: "Sign in as local developer", exact: true }),
    )
    const confirmation = approvalPage.getByRole("heading", {
      name: "Connect Replica canvas",
      exact: true,
    })
    await confirmation.waitFor()
    await approvalPage.getByText(userCode, { exact: true }).waitFor()
    await approvalPage.getByText(localCanvasRepository, { exact: true }).first().waitFor()
    await approveClick(
      approvalPage.getByRole("button", { name: "Approve connection", exact: true }),
    )
    await approvalPage
      .getByText("Connection approved. Return to Copilot to finish connecting.", { exact: true })
      .waitFor()
  } finally {
    if (approvalPage !== page) {
      const approvalVideo = approvalPage.video()
      await approvalPage.close()
      await approvalVideo?.delete()
    }
  }
  if (approvalPage === page) {
    await recording?.checkpoint(
      "hub-approved",
      "Hub confirms approval for the same code and repository",
    )
    await page.goto(canvasUrl)
  }
  await page.getByRole("button", { name: "Hub", exact: true }).waitFor()
  if (approvalPage !== page) {
    await recording?.checkpoint(
      "canvas-connected",
      "The canvas recognizes the approval completed in Hub's browser tab",
    )
  }
}
