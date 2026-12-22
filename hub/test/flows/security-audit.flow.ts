import { it } from "vitest"

import { recordFlow } from "./record-flow"

it("shows real session activity in the Hub security audit", async () => {
  await recordFlow(
    { id: "security-audit", title: "Verify session activity in the security audit" },
    async ({ page, url, step, click, checkpoint }) => {
      const signIn = page.getByRole("button", { name: "Sign in as local developer", exact: true })
      const sessionCreated = page.getByRole("row").filter({ hasText: "session.created" })
      await page.goto(url)
      async function openAudit() {
        await click(page.getByRole("link", { name: "Settings", exact: true }))
        await click(page.getByRole("link", { name: /Security audit/ }))
        await page.getByRole("heading", { name: "Security audit", exact: true }).waitFor()
      }
      await step("Sign in to Hub and open the security audit")
      await click(signIn)
      await page.getByRole("button", { name: /^Account menu for / }).waitFor()
      await openAudit()
      await sessionCreated.waitFor()
      await checkpoint("sign-in-recorded", "The audit records the local developer's sign-in")

      await step("Sign out, sign back in, and reopen the audit")
      await click(page.getByRole("button", { name: /^Account menu for / }))
      await click(page.getByRole("menuitem", { name: "Sign out", exact: true }))
      await click(signIn)
      await page.getByRole("button", { name: /^Account menu for / }).waitFor()
      await openAudit()
      await page.getByRole("row").filter({ hasText: "session.ended" }).waitFor()
      await sessionCreated.nth(1).waitFor()
      await checkpoint("sign-out-recorded", "The audit records the sign-out and the new sign-in")
    },
  )
})
