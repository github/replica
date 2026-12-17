import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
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
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const release = await acquireProgressLock(file)
  try {
    const marks = await readMarks(file)
    marks[id] = Boolean(done)
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify(marks, null, 2)}\n`, {
        flag: "wx",
        mode: 0o600,
      })
      await rename(temporary, file)
    } finally {
      await unlink(temporary).catch((error) => {
        if (error.code !== "ENOENT") throw error
      })
    }
  } finally {
    await release()
  }
}

async function acquireProgressLock(file) {
  const lockFile = `${file}.lock`
  const timeout = Date.now() + 30_000
  while (true) {
    try {
      const handle = await open(lockFile, "wx", 0o600)
      return async () => {
        await handle.close()
        await unlink(lockFile)
      }
    } catch (error) {
      if (error.code !== "EEXIST") throw error
      if (Date.now() >= timeout) {
        throw new Error(`Timed out waiting for the progress file lock: ${lockFile}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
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
