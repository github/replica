import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

export const HUB_HEALTH_URL = "http://127.0.0.1:5173/api/health"

export function progressFile(repoRoot) {
  return path.join(repoRoot, "welcome", ".local", "progress.json")
}

async function readMarks(file) {
  try {
    const marks = JSON.parse(await readFile(file, "utf8"))
    return marks && typeof marks === "object" && !Array.isArray(marks) ? marks : {}
  } catch {
    return {}
  }
}

export async function setStepDone(file, id, done) {
  const marks = await readMarks(file)
  marks[id] = Boolean(done)
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(marks, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, file)
}

export async function isHubRunning(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(HUB_HEALTH_URL, { signal: AbortSignal.timeout(1000) })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Returns whether each step is done. A saved mark, from an agent report or the page, wins.
 * Without one, evidence on this computer can mark a step done, and that result is saved so it
 * stays done after the evidence goes away, such as when Hub stops.
 */
export async function readProgress(file, ids, detectors = {}) {
  const marks = await readMarks(file)
  const done = {}
  for (const id of ids) {
    if (typeof marks[id] === "boolean") {
      done[id] = marks[id]
    } else if (detectors[id] && (await detectors[id]())) {
      await setStepDone(file, id, true)
      done[id] = true
    } else {
      done[id] = false
    }
  }
  return done
}
