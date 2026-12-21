export type CopilotDestination = "session" | "project"

const PROJECT_NAME_MAX_LENGTH = 40

/** Builds the hosted launcher URL for a new Copilot app session or Project. */
export function createPrototypeSubmission({
  repositoryName,
  prompt,
  ...target
}: { repositoryName: string; prompt: string } & (
  | { destination?: "session"; branchName?: string }
  | { destination: "project"; projectName?: string }
)) {
  const appUrl =
    target.destination === "project"
      ? `ghapp://project/new?${new URLSearchParams({
          ...(target.projectName ? { name: target.projectName } : {}),
          repo: repositoryName,
          prompt,
        }).toString()}`
      : `ghapp://session/new?${new URLSearchParams({
          repo: repositoryName,
          ...(target.branchName ? { branch: target.branchName } : {}),
          prompt,
          mode: "autopilot",
        }).toString()}`
  const launcher = new URL("https://github.com/copilot/app/launch")
  launcher.searchParams.set("open", appUrl)
  return { prompt, url: launcher.toString() }
}

/** Names a Project after the brief's first line, cut at a word boundary within the length limit. */
export function createProjectName(brief: string) {
  const line = brief
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find(Boolean)
  if (!line) return undefined

  const characters = Array.from(line)
  if (characters.length <= PROJECT_NAME_MAX_LENGTH) return line

  const candidate = characters.slice(0, PROJECT_NAME_MAX_LENGTH + 1).join("")
  const boundary = candidate.search(/\s\S*$/)
  const name = boundary > 0 ? candidate.slice(0, boundary).trimEnd() : ""
  return name || undefined
}
