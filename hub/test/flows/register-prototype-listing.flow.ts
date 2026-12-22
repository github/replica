import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

it("registers an unlisted branch and finds its saved listing in the gallery", async () => {
  await recordFlow(
    { id: "register-prototype-listing", title: "Register a prototype listing" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      const branch = "prototype/listing-draft"
      const title = "Trail condition report"
      const description = "Help trail stewards compare updates before a route reopens."
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))

      const editListings = page.getByRole("link", { name: "Edit prototype listings", exact: true })
      await editListings.waitFor()
      await step("Open Edit prototype listings")
      await pause()
      await click(editListings)
      const available = page.getByRole("region", { name: "Available branches", exact: true })
      const addBranch = available.getByRole("button", {
        name: `Add to Hub: ${branch}`,
        exact: true,
      })
      await addBranch.waitFor()
      await checkpoint("available-branch", "The draft branch is available to add to Hub")

      await step("Name and describe the prototype")
      await pause()
      await click(addBranch)
      const registration = page.getByRole("dialog", { name: "Add branch to Hub", exact: true })
      await registration.getByRole("textbox", { name: /^Name\b/ }).fill(title)
      await registration
        .getByRole("textbox", { name: "Description (optional)", exact: true })
        .fill(description)

      await step("Add the branch to Hub")
      await pause()
      await click(registration.getByRole("button", { name: "Add to Hub", exact: true }))
      const registered = page.getByRole("region", { name: "Prototypes in Hub", exact: true })
      const edit = registered.getByRole("button", { name: `Edit details: ${branch}`, exact: true })
      await registered
        .getByRole("listitem")
        .filter({
          has: page.getByRole("button", { name: `Edit details: ${branch}`, exact: true }),
          hasText: title,
        })
        .waitFor()
      await addBranch.waitFor({ state: "hidden" })
      await checkpoint("registered", "The draft has moved to Prototypes in Hub")

      await step("Find the new listing in the gallery")
      await pause()
      await click(page.getByRole("link", { name: "Back to prototypes", exact: true }))
      const listing = page
        .getByRole("region", { name: "Prototypes", exact: true })
        .getByRole("link", { name: title, exact: true })
      await listing.waitFor()
      await page.reload()
      await listing.waitFor()
      await checkpoint("gallery-listing", "The new listing is still in the gallery after reload")

      await step("Check the saved description")
      await pause()
      await click(editListings)
      await click(edit)
      const details = page.getByRole("dialog", { name: "Edit prototype details", exact: true })
      const savedDescription = details.getByRole("textbox", {
        name: "Description (optional)",
        exact: true,
      })
      await expect.poll(() => savedDescription.inputValue()).toBe(description)
      // The dialog's scroll animation cannot finish while the dialog is open.
      await details.evaluate((dialog) => {
        for (const animation of dialog.getAnimations({ subtree: true })) {
          if (animation.timeline && !(animation.timeline instanceof DocumentTimeline)) {
            animation.cancel()
          }
        }
      })
      await step("The prototype keeps the saved description")
      await checkpoint("saved-description", "The reopened dialog shows the saved description")
      await click(details.getByRole("button", { name: "Cancel", exact: true }))
      await details.waitFor({ state: "hidden" })
    },
  )
})
