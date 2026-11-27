import { ThemeProvider } from "@primer/react-brand"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LearningsPage } from "."
import {
  Active,
  Member,
  Rejected,
  Suggestion,
  SuggestedUpdate,
  SuggestionWithOpposingEvidence,
} from "./detail/stories"
import story, { CopilotRefused, EmptyStatus, FirstVisit, IdentityRevalidation } from "./stories"
import type { LearningsPageData } from "./types"

function renderPage(data: LearningsPageData) {
  render(
    <ThemeProvider>
      <LearningsPage data={data} />
    </ThemeProvider>,
  )
}

describe("LearningsPage()", () => {
  it("links each status, search, and learning to an address people can share", () => {
    renderPage(story.args.data)
    const filters = screen.getByRole("navigation", { name: "Learning status" })
    const search = screen.getByRole("search")

    expect(within(filters).getByRole("link", { name: /Suggested/ })).toHaveAttribute(
      "aria-current",
      "true",
    )
    expect(within(filters).getByRole("link", { name: /Rejected/ })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings?status=rejected",
    )
    expect(search).toHaveAttribute("action", "/repositories/2001/learnings")
    expect(search.querySelector('[name="status"]')).toHaveValue("suggested")
    expect(screen.getByRole("link", { name: /Show a visible label/ })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings?status=suggested&learning=mem_7eb35ba21bbe6c45a9a296b4",
    )
  })

  it("moves focus into a learning when it opens and back to it when it closes", () => {
    const { rerender } = render(
      <ThemeProvider>
        <LearningsPage data={story.args.data} />
      </ThemeProvider>,
    )

    rerender(
      <ThemeProvider>
        <LearningsPage data={Suggestion.args!.data!} />
      </ThemeProvider>,
    )
    expect(document.getElementById("learning-detail-heading")).toHaveFocus()

    rerender(
      <ThemeProvider>
        <LearningsPage data={story.args.data} />
      </ThemeProvider>,
    )
    expect(screen.getByRole("link", { name: /Show a visible label/ })).toHaveFocus()
  })

  it("explains an empty status and an empty repository", () => {
    renderPage(EmptyStatus.args!.data!)
    expect(screen.getByText("No rejected learnings")).toBeVisible()

    renderPage(FirstVisit.args!.data!)
    expect(screen.getByText("No active learnings")).toBeVisible()
  })

  it("accepts a suggestion as written with the digest the person saw", () => {
    renderPage(Suggestion.args!.data!)
    const form = screen.getByRole("button", { name: "Accept learning" }).closest("form")

    expect(form).toHaveAttribute(
      "action",
      "/repositories/2001/learnings/mem_7eb35ba21bbe6c45a9a296b4/decision",
    )
    expect(form?.querySelector('[name="decision"]')).toHaveValue("accept")
    expect(form?.querySelector('[name="digest"]')).toHaveValue(`sha256:${"a".repeat(64)}`)
    expect(form?.querySelector('[name="authenticity_token"]')).toHaveValue("storybook-token")
    expect(screen.getByRole("link", { name: "Back to learnings" })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings?status=suggested",
    )
  })

  it("applies a suggested update by its id with the suggested wording", () => {
    renderPage(SuggestedUpdate.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Apply update" }))
    const form = screen.getByRole("textbox", { name: "Why apply it?" }).closest("form")

    expect(form?.querySelector('[name="decision"]')).toHaveValue("apply_update")
    expect(form?.querySelector('[name="proposalId"]')).toHaveValue("upd_two_equal_actions")
    expect(form?.querySelector('[name="digest"]')).toBeNull()
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Guidance" }).value).toContain(
      "Use one primary button for each form",
    )
  })

  it("requires a reason before rejecting a suggestion", () => {
    renderPage(Suggestion.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Reject suggestion" }))
    const reason = screen.getByRole("textbox", { name: "Why reject it?" })

    expect(reason).toBeRequired()
    expect(reason.closest("form")?.querySelector('[name="decision"]')).toHaveValue("reject")
    expect(reason.closest("form")?.querySelector('[name="digest"]')).toHaveValue(
      `sha256:${"a".repeat(64)}`,
    )
  })

  it("edits an active learning from its stored wording with a reason", () => {
    renderPage(Active.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Edit learning" }))
    const content = screen.getByRole("textbox", { name: "Guidance" })
    const form = content.closest("form")

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Use one primary button per form",
    )
    expect(content).toHaveValue(
      "Use one primary button per form, labeled with the action it takes.",
    )
    expect(screen.getByRole("textbox", { name: "Why change it?" })).toBeRequired()
    expect(form?.querySelector('[name="decision"]')).toHaveValue("edit")
    expect(form?.querySelector('[name="digest"]')).toHaveValue(`sha256:${"b".repeat(64)}`)
  })

  it("rejects an active learning without needing its digest", () => {
    renderPage(Active.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Reject learning" }))
    const retire = screen.getByRole("textbox", { name: "Why reject it?" }).closest("form")
    expect(retire?.querySelector('[name="decision"]')).toHaveValue("retire")
    expect(retire?.querySelector('[name="digest"]')).toBeNull()
  })

  it("shows why a learning was rejected and accepts it again with a reason", () => {
    renderPage(Rejected.args!.data!)
    expect(
      screen.getByText(/would break the back button/, { selector: ".learning-library__reason p" }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Accept learning" }))
    const reinstate = screen.getByRole("textbox", { name: "Why accept it now?" }).closest("form")
    expect(reinstate?.querySelector('[name="decision"]')).toHaveValue("reinstate")
  })

  it("shows members the history and evidence without decision controls", () => {
    renderPage(Member.args!.data!)
    const history = screen.getByRole("region", { name: "Decision history" })

    expect(within(history).getByText("Edited")).toBeVisible()
    expect(history).toHaveTextContent("Name the action so the rule is easier to apply.")
    expect(screen.getByText("1 more comment that Hub cannot show here")).toBeVisible()
    expect(screen.queryByRole("button", { name: /learning/ })).not.toBeInTheDocument()
  })

  it("separates opposing comments and lists the guidance a suggestion replaces", () => {
    renderPage(SuggestionWithOpposingEvidence.args!.data!)
    const support = screen.getByRole("region", { name: "Review comments" })
    const dissent = screen.getByRole("region", { name: "What reviewers disagreed with" })

    expect(dissent).toHaveTextContent("The existing visible labels already explain these fields.")
    expect(dissent).toHaveTextContent("1 more opposing comment that Hub cannot show here")
    expect(support).not.toHaveTextContent("The existing visible labels")
    expect(support).toHaveTextContent("The user deleted this comment.")
    expect(screen.getByRole("region", { name: "Accepting this replaces" })).toHaveTextContent(
      "Use one primary button per form",
    )
  })

  it("explains identity revalidation without calling it corruption", () => {
    renderPage(IdentityRevalidation.args!.data!)

    expect(
      screen.getByText(/Earlier suggestions or accepted learnings need identity revalidation/),
    ).toBeVisible()
    expect(screen.getByRole("link", { name: /wording is withheld/ })).toBeVisible()
    expect(screen.queryByText(/failed the store's integrity checks/)).not.toBeInTheDocument()
  })

  it("warns that Copilot refused the token while keeping decisions available", () => {
    renderPage(CopilotRefused.args!.data!)
    expect(
      screen.getByText(/Copilot refused Hub's Copilot token on October 9, 2026/),
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Find learnings now" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Show a visible label/ })).toBeInTheDocument()
  })
})
