import { ThemeProvider } from "@primer/react/next"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { LearningsPage } from "."
import {
  Active,
  Member,
  Rejected,
  SuggestedUpdate,
  Suggestion,
  SuggestionWithOpposingEvidence,
} from "./detail/stories"
import story, {
  CopilotRefused,
  Default,
  EmptyStatus,
  FirstVisit,
  IdentityRevalidation,
  LocalLearning,
  LocalLearningSetup,
} from "./stories"
import type { LearningsPageData } from "./types"

function renderPage(data: LearningsPageData) {
  render(
    <ThemeProvider>
      <LearningsPage data={data} />
    </ThemeProvider>,
  )
}

describe("LearningsPage()", () => {
  it("keeps the repository's run and settings actions beside the Learnings title", () => {
    renderPage(Default.args!.data!)
    const header = screen.getByRole("heading", { name: "Learnings", level: 1 }).closest("header")!

    expect(header).toHaveClass("repository-page-header")
    expect(within(header).getByRole("button", { name: "Find learnings now" })).toBeVisible()
    expect(within(header).getByRole("link", { name: /settings/i })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings/settings",
    )
  })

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
    expect(screen.getByRole("link", { name: /Say which date to fix/ })).toHaveAttribute(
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
    expect(screen.getByRole("heading", { level: 1, name: /Say which date to fix/ })).toHaveFocus()

    rerender(
      <ThemeProvider>
        <LearningsPage data={story.args.data} />
      </ThemeProvider>,
    )
    expect(screen.getByRole("link", { name: /Say which date to fix/ })).toHaveFocus()
  })

  it("explains an empty status and an empty repository", () => {
    renderPage(EmptyStatus.args!.data!)
    expect(screen.getByText("No rejected learnings")).toBeVisible()

    renderPage(FirstVisit.args!.data!)
    expect(screen.getByText("No active learnings")).toBeVisible()
  })

  it("keeps the return link and review decisions beside the selected learning's title", () => {
    renderPage(Suggestion.args!.data!)
    const header = screen
      .getByRole("heading", { level: 1, name: /Say which date to fix/ })
      .closest("header")!

    expect(header).toHaveClass("repository-page-header")
    expect(within(header).getByRole("link", { name: "Back to learnings" })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings?status=suggested",
    )
    expect(within(header).getByRole("button", { name: "Accept learning" })).toBeVisible()
    expect(within(header).getByRole("button", { name: "Reject suggestion" })).toBeVisible()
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
    expect(form?.querySelector('[name="authenticity_token"]')).not.toBeInTheDocument()
  })

  it("requires a reason before rejecting a suggestion", () => {
    renderPage(Suggestion.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Reject suggestion" }))
    const dialog = within(screen.getByRole("alertdialog", { name: "Reject suggestion" }))
    const reason = dialog.getByRole("textbox", { name: /^Why reject it\?/ })
    const reject = dialog.getByRole<HTMLButtonElement>("button", { name: "Reject suggestion" })
    const form = reason.closest("form")
    if (!form) throw new Error("The rejection reason must belong to a form.")
    const submitted = vi.fn((event: SubmitEvent) => event.preventDefault())
    form.addEventListener("submit", submitted)
    onTestFinished(() => form.removeEventListener("submit", submitted))

    expect(reason).toBeRequired()
    expect(reject.form).toBe(form)
    expect(form.querySelector('[name="decision"]')).toHaveValue("reject")
    expect(form.querySelector('[name="digest"]')).toHaveValue(`sha256:${"a".repeat(64)}`)
    fireEvent.click(reject)
    expect(submitted).not.toHaveBeenCalled()
    expect(reason).toBeInvalid()
  })

  it("edits an active learning from its stored wording with a reason", () => {
    renderPage(Active.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Edit learning" }))
    const content = screen.getByRole("textbox", { name: /^Guidance/ })
    const form = content.closest("form")

    expect(screen.getByRole("textbox", { name: /^Title/ })).toHaveValue(
      "Show progress in multi-step flows",
    )
    expect(content).toHaveValue(
      "Show a step indicator at the top of any flow with more than one step.",
    )
    const fullGuidance = "a".repeat(3999) + "🙂"
    fireEvent.change(content, { target: { value: fullGuidance + "!" } })
    expect(content).toBeInvalid()
    fireEvent.change(content, { target: { value: fullGuidance } })
    expect(content).toBeValid()
    const title = screen.getByRole("textbox", { name: /^Title/ })
    fireEvent.change(title, { target: { value: "" } })
    expect(title).toBeValid()
    fireEvent.change(content, { target: { value: "" } })
    expect((content as HTMLTextAreaElement).validity.valueMissing).toBe(true)
    expect(screen.getByRole("textbox", { name: /^Why change it\?/ })).toBeRequired()
    expect(form?.querySelector('[name="decision"]')).toHaveValue("edit")
    expect(form?.querySelector('[name="digest"]')).toHaveValue(`sha256:${"b".repeat(64)}`)
  })

  it("requires a suggested update's new title before applying it", () => {
    const data = SuggestedUpdate.args!.data!
    if (data.accessDenied) throw new Error("Expected the learnings library")
    const selected = data.library.selected!
    renderPage({
      ...data,
      library: {
        ...data.library,
        selected: {
          ...selected,
          updates: [{ ...selected.updates[0]!, title: "Show progress on small screens" }],
        },
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "Apply update" }))
    const title = screen.getByRole<HTMLInputElement>("textbox", { name: /^Title/ })

    expect(title).toHaveValue("Show progress on small screens")
    fireEvent.change(title, { target: { value: "" } })
    expect(title.validity.valueMissing).toBe(true)
  })

  it("rejects an active learning without needing its digest", () => {
    renderPage(Active.args!.data!)
    fireEvent.click(screen.getByRole("button", { name: "Reject learning" }))
    const retire = screen.getByRole("textbox", { name: /^Why reject it\?/ }).closest("form")
    expect(retire?.querySelector('[name="decision"]')).toHaveValue("retire")
    expect(retire?.querySelector('[name="digest"]')).toBeNull()
  })

  it("shows why a learning was rejected and accepts it again with a reason", () => {
    renderPage(Rejected.args!.data!)
    expect(
      screen.getByText(/hides what the other rooms offer/, {
        selector: ".learning-library__reason p",
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Accept learning" }))
    const reinstate = screen.getByRole("textbox", { name: /^Why accept it now\?/ }).closest("form")
    expect(reinstate?.querySelector('[name="decision"]')).toHaveValue("reinstate")
  })

  it("shows members the history and evidence without decision controls", () => {
    renderPage(Member.args!.data!)
    const history = screen.getByRole("region", { name: "Decision history" })

    expect(within(history).getByText("Edited")).toBeVisible()
    expect(history).toHaveTextContent("Say which flows need it so the rule is easier to apply.")
    expect(screen.getByText("1 more evidence source that Hub cannot show here")).toBeVisible()
    expect(screen.queryByRole("button", { name: /learning/ })).not.toBeInTheDocument()
  })

  it("shows an outcome's before and after screenshots beside its result", () => {
    renderPage(Active.args!.data!)
    const outcomes = screen.getByRole("region", { name: "Observed outcomes" })

    expect(
      within(outcomes).getByRole("img", {
        name: "Before screenshot of Boarding reservation, Build 12",
      }),
    ).toHaveAttribute("src", "/prototype-preview/clover-house/reservation-before-steps.png")
    expect(
      within(outcomes).getByRole("img", {
        name: "After screenshot of Boarding reservation, Build 12",
      }),
    ).toHaveAttribute("src", "/prototype-preview/clover-house/reservation-with-steps.png")
    expect(within(outcomes).getAllByRole("img")).toHaveLength(2)
  })

  it("separates conflicting evidence and lists the guidance a suggestion replaces", () => {
    renderPage(SuggestionWithOpposingEvidence.args!.data!)
    const support = screen.getByRole("region", { name: "Supporting evidence" })
    const dissent = screen.getByRole("region", { name: "Conflicting evidence" })

    expect(dissent).toHaveTextContent("The red border already shows which date is wrong.")
    expect(dissent).toHaveTextContent(
      "1 more conflicting evidence source that Hub cannot show here",
    )
    expect(support).not.toHaveTextContent("The red border already")
    expect(support).toHaveTextContent("The user deleted this comment.")
    expect(screen.getByRole("region", { name: "Accepting this replaces" })).toHaveTextContent(
      "Mark a field with a red border",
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
    expect(screen.getByRole("link", { name: /Say which date to fix/ })).toBeInTheDocument()
  })

  it("shows Solo activity even when the checkout has only a few runs", () => {
    renderPage(LocalLearning.args!.data!)

    expect(screen.getByRole("group", { name: "Daily learning activity for 2026" })).toBeVisible()
    expect(screen.getByText(/Run completed · Started by your agent/)).toBeVisible()
  })

  it("shows a hosted member the day's run count instead of an individual run's outcome", () => {
    renderPage({
      ...story.args.data,
      settingsPath: null,
      activity: [
        {
          date: "2026-11-26",
          runState: "aggregate",
          runs: 2,
          startedBy: null,
          startedAt: null,
          commentsAnalyzed: 4,
          commentsTagged: 3,
          suggestions: 1,
        },
      ],
    })

    expect(
      screen.getByRole("button", { pressed: true, name: /^November 26, 2026,.*2 runs/ }),
    ).toBeVisible()
    expect(screen.getByText("2 learning runs")).toBeVisible()
  })

  it("shows the calendar before a local checkout has set up Solo", () => {
    renderPage(LocalLearningSetup.args!.data!)

    expect(screen.getByRole("group", { name: "Daily learning activity for 2026" })).toBeVisible()
    expect(screen.getByText("No learning run")).toBeVisible()
  })
})
