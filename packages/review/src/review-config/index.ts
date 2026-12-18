import { SYSTEM_MESSAGE_SECTIONS, type SystemMessageSection } from "@github/copilot-sdk"
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"

export const reviewConfigFile = join(import.meta.dirname, "../../reviewers/config.json")

export interface Reviewer {
  name: string
  // The reviewer's method, added to the system message.
  method: string
}

export interface ReviewSettings {
  model: string
  reasoningEffort?: string
  // Sections of the runtime's own system prompt that reviews leave out.
  removeSections?: SystemMessageSection[]
  // Reviews that run at once.
  concurrency: number
  timeoutMs: number
  // The user message, with {{root}}, {{skipped}} and {{diff}} placeholders.
  prompt: string
  reviewers: Reviewer[]
  // Reviewers that review each pull request.
  panel: string[]
}

interface ConfigFile {
  model: string
  reasoningEffort?: string
  removeSections?: string[]
  concurrency: number
  timeoutMinutes: number
  prompt: string
  reviewers: { name: string; method: string[] }[]
  panel?: string[]
}

// Reads the reviewer panel. Prompt and method files are relative to the config file.
export async function loadReviewConfig(file = reviewConfigFile): Promise<ReviewSettings> {
  const config = JSON.parse(await readFile(file, "utf8")) as ConfigFile
  const names = config.reviewers.map(({ name }) => name)
  const repeated = names.find((name, index) => names.indexOf(name) !== index)
  if (repeated) throw new Error(`${file} names the reviewer ${repeated} more than once.`)
  // A misspelled name would otherwise drop that reviewer from every review without a word.
  const panel = config.panel ?? names
  const outsider = panel.find((name) => !names.includes(name))
  if (outsider) {
    throw new Error(`${file} puts ${outsider} on the panel, but has no reviewer by that name.`)
  }
  if (panel.length === 0) throw new Error(`${file} has an empty panel.`)
  // The runtime ignores a section it doesn't know, which would quietly keep it.
  const removeSections = config.removeSections ?? []
  const unknown = removeSections.find((section) => !Object.hasOwn(SYSTEM_MESSAGE_SECTIONS, section))
  if (unknown) {
    throw new Error(
      `${file} removes ${unknown}, which isn't a section of the runtime's system prompt.`,
    )
  }
  const read = (path: string) => readFile(join(dirname(file), path), "utf8")
  return {
    model: config.model,
    ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
    ...(removeSections.length > 0
      ? { removeSections: removeSections as SystemMessageSection[] }
      : {}),
    concurrency: Math.max(1, config.concurrency),
    timeoutMs: config.timeoutMinutes * 60_000,
    prompt: await read(config.prompt),
    reviewers: await Promise.all(
      config.reviewers.map(async ({ name, method }) => ({
        name,
        method: (await Promise.all(method.map(read))).map((text) => text.trimEnd()).join("\n\n"),
      })),
    ),
    panel,
  }
}

export interface PromptValues {
  root: string
  skipped: string[]
  diff: string
}

// Fills the prompt's placeholders. The diff goes in last and verbatim, so text
// in it that looks like a placeholder or a replacement pattern stays as it is.
export function renderPrompt(template: string, { root, skipped, diff }: PromptValues) {
  const listed = skipped.length > 0 ? skipped.map((path) => `\`${path}\``).join(", ") : "none"
  return template
    .replaceAll("{{root}}", () => root)
    .replaceAll("{{skipped}}", () => listed)
    .replaceAll("{{diff}}", () => diff)
}
