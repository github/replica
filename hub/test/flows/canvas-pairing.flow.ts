import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

it("approves a canvas connection and revokes it", async () => {
  await recordFlow(
    { id: "canvas-pairing", title: "Connect the canvas to Hub" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await page
        .getByRole("button", { name: "Choose repository. local/validation selected", exact: true })
        .waitFor()

      // The canvas extension calls these endpoints outside the browser, so the flow does the same.
      function canvasRequest(path: string, body: object) {
        return fetch(new URL(path, url), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Replica-Canvas-Version": "1" },
          body: JSON.stringify(body),
        })
      }
      const started = await canvasRequest("/api/canvas/pairings", {
        repository: "local/validation",
      })
      expect(started.status).toBe(201)
      const { deviceCode, userCode, verificationUrl } = (await started.json()) as {
        deviceCode: string
        userCode: string
        verificationUrl: string
      }

      await page.goto(verificationUrl)
      await page.getByRole("heading", { name: "Connect Replica canvas", exact: true }).waitFor()
      await page.getByText(userCode, { exact: true }).waitFor()
      await checkpoint("code", "Hub shows the canvas connection code and repository")

      await step("Approve the connection")
      await pause()
      await click(page.getByRole("button", { name: "Approve connection", exact: true }))
      await page
        .getByText("Connection approved. Return to Copilot to finish connecting.", { exact: true })
        .waitFor()
      const token = await canvasRequest("/api/canvas/pairings/token", { device_code: deviceCode })
      expect(token.ok).toBe(true)

      await step("Find the connection in Settings")
      await pause()
      await click(
        page
          .getByRole("navigation", { name: "Security and settings", exact: true })
          .getByRole("link", { name: "Settings", exact: true }),
      )
      await click(
        page
          .getByRole("navigation", { name: "Settings sections", exact: true })
          .getByRole("link", { name: "Canvas connections", exact: true }),
      )
      const connection = page.getByRole("listitem").filter({ hasText: "local/validation" })
      await connection.waitFor()
      await checkpoint("approved", "The finished connection is listed in Canvas connections")

      await step("Open /settings/canvas, the older Canvas settings address")
      await pause()
      await page.goto(new URL("/settings/canvas", url).href)
      await expect.poll(() => new URL(page.url()).pathname).toBe("/canvas/connections")
      await connection.waitFor()
      await checkpoint("canvas-settings", "Canvas settings opens the same Canvas connections list")

      await step("Revoke the connection")
      await pause()
      page.once("dialog", (dialog) => void dialog.accept())
      await click(connection.getByRole("button", { name: "Revoke", exact: true }))
      await page
        .getByText("No active connections. Open the Replica canvas in Copilot to start one.", {
          exact: true,
        })
        .waitFor()
      await checkpoint("revoked", "No canvas connections remain")
    },
  )
})
