import { PROJECT_NAME_MAX_LENGTH } from "./constants"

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
