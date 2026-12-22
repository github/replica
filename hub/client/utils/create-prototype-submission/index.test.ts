import { describe, expect, it } from "vitest"

import { createPrototypeSubmission } from "."

describe("createPrototypeSubmission()", () => {
  it("encodes the repository, source branch and complete prompt in the app launcher", () => {
    const prompt = "Change the header & footer.\n\nCreate a new prototype."
    const submission = createPrototypeSubmission({
      repositoryName: "github/prototype",
      branchName: "release/base",
      prompt,
    })
    const launcher = new URL(submission.url)
    const appUrl = new URL(launcher.searchParams.get("open")!)
    expect(launcher.origin).toBe("https://github.com")
    expect(launcher.pathname).toBe("/copilot/app/launch")
    expect(appUrl.protocol).toBe("ghapp:")
    expect(appUrl.searchParams.get("repo")).toBe("github/prototype")
    expect(appUrl.searchParams.get("branch")).toBe("release/base")
    expect(appUrl.searchParams.has("base_branch")).toBe(false)
    expect(appUrl.searchParams.get("prompt")).toBe(prompt)
    expect(appUrl.searchParams.get("mode")).toBe("autopilot")
    expect(submission.prompt).toBe(prompt)
  })

  it("keeps the existing new-prototype handoff without a branch", () => {
    const submission = createPrototypeSubmission({
      repositoryName: "github/prototype",
      prompt: "Build a welcome page.",
    })
    const appUrl = new URL(new URL(submission.url).searchParams.get("open")!)
    expect(appUrl.searchParams.has("branch")).toBe(false)
    expect(appUrl.searchParams.has("base_branch")).toBe(false)
  })

  it("opens a new Project with its name, repository and prompt but no branch or mode", () => {
    const prompt = "Compare A & B #2 at 100%\n\nCreate a new prototype branch."
    const submission = createPrototypeSubmission({
      destination: "project",
      repositoryName: "github/my repo",
      projectName: "Compare A & B #2 at 100%",
      prompt,
    })
    const launcher = new URL(submission.url)
    const open = launcher.searchParams.get("open")!
    const appUrl = new URL(open)
    expect(`${launcher.origin}${launcher.pathname}`).toBe("https://github.com/copilot/app/launch")
    expect([...launcher.searchParams.keys()]).toEqual(["open"])
    expect(open).toMatch(/^ghapp:\/\/project\/new\?/)
    expect([...appUrl.searchParams.entries()]).toEqual([
      ["name", "Compare A & B #2 at 100%"],
      ["repo", "github/my repo"],
      ["prompt", prompt],
    ])
    expect(submission.prompt).toBe(prompt)
  })

  it("omits the Project name when there is none", () => {
    const submission = createPrototypeSubmission({
      destination: "project",
      repositoryName: "github/prototype",
      prompt: "Build a welcome page.",
    })
    const appUrl = new URL(new URL(submission.url).searchParams.get("open")!)
    expect(appUrl.searchParams.has("name")).toBe(false)
    expect(appUrl.searchParams.get("repo")).toBe("github/prototype")
  })
})
