import { createHash, randomBytes } from "node:crypto"
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { open, readdir, rename, rm } from "node:fs/promises"
import path from "node:path"
import { canonicalJson } from "./canonical-json.mjs"
import { LearningError } from "./errors.mjs"
import { NO_FOLLOW, assertOwnPath, openError } from "./providers/files.mjs"
import { createFileLock } from "./providers/lock.mjs"

/** The most bytes one screenshot may hold, so a report cannot fill the disk. */
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024
/** The most screenshot bytes one usage report may hold, so a report cannot exhaust memory. */
export const MAX_REPORT_SCREENSHOT_BYTES = 100 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const DIGEST = /^sha256:[0-9a-f]{64}$/

/** The SHA-256 a screenshot record names for these bytes. */
export function screenshotDigest(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`
}

/** Refuse bytes that are not one PNG within the size limit. */
export function assertScreenshot(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array))
    throw new LearningError("invalid_input", "A screenshot must be PNG bytes.")
  if (bytes.length > MAX_SCREENSHOT_BYTES)
    throw new LearningError("invalid_input", "A screenshot can be at most 10 MB.")
  if (!PNG_SIGNATURE.equals(Buffer.from(bytes.subarray(0, PNG_SIGNATURE.length))))
    throw new LearningError("invalid_input", "A screenshot must be a PNG image.")
}

/**
 * Keep screenshot bytes on this machine, named by their SHA-256, in a private directory. The
 * learning records hold only the digest, so the same image is stored once, a deleted record
 * can take its image with it, and a damaged file is found when it is read.
 * Repositories can share one directory, so each one that stores an image leaves
 * an empty marker beside it, and the image goes only when no other repository's
 * marker is left.
 *
 * @param {string} directory where the images live, such as <data directory>/evidence
 */
export function createScreenshotStore(directory) {
  const root = path.resolve(directory)

  function fileFor(digest) {
    if (!DIGEST.test(digest ?? ""))
      throw new LearningError("invalid_input", "A screenshot is named by its sha256 digest.")
    return path.join(root, `${digest.slice("sha256:".length)}.png`)
  }

  function ownerFor(scope) {
    return createHash("sha256").update(canonicalJson(scope)).digest("hex").slice(0, 32)
  }

  function markerFor(digest, scope) {
    return path.join(root, `${digest.slice("sha256:".length)}.${ownerFor(scope)}.owner`)
  }

  /** True when any repository's marker still claims the image. */
  async function marked(digest) {
    const prefix = `${digest.slice("sha256:".length)}.`
    const names = await readdir(root).catch((error) => {
      if (error.code === "ENOENT") return []
      throw error
    })
    return names.some((name) => name.startsWith(prefix) && name.endsWith(".owner"))
  }

  function ensureRoot() {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    assertOwnPath(path.dirname(root), root, lstatSync(root), {
      directory: true,
    })
  }

  /** The stored bytes, or null when they are gone. Refuses bytes that no longer match. */
  async function read(digest) {
    const target = fileFor(digest)
    let handle
    try {
      handle = await open(target, constants.O_RDONLY | NO_FOLLOW)
    } catch (error) {
      if (error.code === "ENOENT") return null
      throw openError(root, target, error)
    }
    try {
      assertOwnPath(root, target, await handle.stat())
      const bytes = await handle.readFile()
      if (screenshotDigest(bytes) !== digest)
        throw new LearningError(
          "storage_corrupt",
          `The screenshot stored for ${digest} has other bytes.`,
        )
      return bytes
    } finally {
      await handle.close()
    }
  }

  return {
    // Screenshots can show private work, so every report that keeps one names an
    // active grant that lets Copilot see it.
    requiresGrant: true,
    /** Keep bytes while the provider holds its consent write lock. */
    putSync(bytes, scope) {
      assertScreenshot(bytes)
      const digest = screenshotDigest(bytes)
      ensureRoot()
      const marker = markerFor(digest, scope)
      try {
        closeSync(openSync(marker, constants.O_WRONLY | constants.O_CREAT | NO_FOLLOW, 0o600))
      } catch (error) {
        throw openError(root, marker, error)
      }
      const target = fileFor(digest)
      const existing = lstatSync(target, { throwIfNoEntry: false })
      if (existing) {
        assertOwnPath(root, target, existing)
        let descriptor
        try {
          descriptor = openSync(target, constants.O_RDONLY | NO_FOLLOW)
        } catch (error) {
          if (error.code !== "ENOENT") throw openError(root, target, error)
        }
        try {
          if (descriptor !== undefined) {
            assertOwnPath(root, target, fstatSync(descriptor))
            if (screenshotDigest(readFileSync(descriptor)) === digest) return digest
          }
        } finally {
          if (descriptor !== undefined) closeSync(descriptor)
        }
      }
      const temporary = path.join(root, `.${ownerFor(scope)}.${randomBytes(8).toString("hex")}.tmp`)
      let descriptor
      try {
        descriptor = openSync(
          temporary,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
          0o600,
        )
        writeFileSync(descriptor, bytes)
        fsyncSync(descriptor)
        closeSync(descriptor)
        descriptor = undefined
        renameSync(temporary, target)
      } catch (error) {
        if (descriptor !== undefined) closeSync(descriptor)
        rmSync(temporary, { force: true })
        throw openError(root, temporary, error)
      }
      return digest
    },

    /** Serialize a repository's report writes and deletion across processes. */
    async withScopeLock(scope, work) {
      ensureRoot()
      let entered = false
      try {
        return await createFileLock({
          path: path.join(root, `.scope-${ownerFor(scope)}.lock`),
        }).run(() => {
          entered = true
          return work()
        })
      } catch (error) {
        if (!entered && error instanceof LearningError)
          throw new LearningError(error.code, "The screenshot lock could not be acquired.")
        throw error
      }
    },

    /** Keep bytes while the provider holds its consent write lock. */
    putSync(bytes, scope) {
      assertScreenshot(bytes)
      const digest = screenshotDigest(bytes)
      ensureRoot()
      const marker = markerFor(digest, scope)
      try {
        closeSync(openSync(marker, constants.O_WRONLY | constants.O_CREAT | NO_FOLLOW, 0o600))
      } catch (error) {
        throw openError(root, marker, error)
      }
      const target = fileFor(digest)
      const existing = lstatSync(target, { throwIfNoEntry: false })
      if (existing) {
        assertOwnPath(root, target, existing)
        let descriptor
        try {
          descriptor = openSync(target, constants.O_RDONLY | NO_FOLLOW)
        } catch (error) {
          if (error.code !== "ENOENT") throw openError(root, target, error)
        }
        try {
          if (descriptor !== undefined) {
            assertOwnPath(root, target, fstatSync(descriptor))
            if (screenshotDigest(readFileSync(descriptor)) === digest) return digest
          }
        } finally {
          if (descriptor !== undefined) closeSync(descriptor)
        }
      }
      const temporary = path.join(root, `.${ownerFor(scope)}.${randomBytes(8).toString("hex")}.tmp`)
      let descriptor
      try {
        descriptor = openSync(
          temporary,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
          0o600,
        )
        writeFileSync(descriptor, bytes)
        fsyncSync(descriptor)
        closeSync(descriptor)
        descriptor = undefined
        renameSync(temporary, target)
      } catch (error) {
        if (descriptor !== undefined) closeSync(descriptor)
        rmSync(temporary, { force: true })
        throw openError(root, temporary, error)
      }
      return digest
    },

    /** Keep the bytes for a repository, once per digest, and return the digest. */
    async put(bytes, scope) {
      assertScreenshot(bytes)
      const digest = screenshotDigest(bytes)
      ensureRoot()
      // The marker comes before the image check; remove relies on that order.
      const marker = markerFor(digest, scope)
      try {
        await (
          await open(marker, constants.O_WRONLY | constants.O_CREAT | NO_FOLLOW, 0o600)
        ).close()
      } catch (error) {
        throw openError(root, marker, error)
      }
      const target = fileFor(digest)
      const existing = lstatSync(target, { throwIfNoEntry: false })
      if (existing) {
        assertOwnPath(root, target, existing)
        // A damaged file would make every later reference unreadable, so it is replaced.
        const kept = await read(digest).catch((error) => {
          if (error.code !== "storage_corrupt") throw error
          return null
        })
        if (kept) return digest
      }
      // Write a private temporary file, then rename it, so a reader never sees half an image.
      const temporary = path.join(root, `.${ownerFor(scope)}.${randomBytes(8).toString("hex")}.tmp`)
      let handle
      try {
        handle = await open(
          temporary,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
          0o600,
        )
        await handle.writeFile(bytes)
        await handle.sync()
      } catch (error) {
        await rm(temporary, { force: true })
        throw openError(root, temporary, error)
      } finally {
        await handle?.close()
      }
      await rename(temporary, target)
      return digest
    },

    read,

    /** Remove this repository's markers, including those left by failed reports. */
    async removeScope(scope, retained = []) {
      const owner = ownerFor(scope)
      const keep = new Set(retained)
      const temporary = new RegExp(`^\\.${owner}\\.[0-9a-f]{16}\\.tmp$`)
      const removing = new RegExp(`^\\.${owner}\\.([0-9a-f]{64})\\.[0-9a-f]{16}\\.removing$`)
      const names = await readdir(root).catch((error) => {
        if (error.code === "ENOENT") return []
        throw error
      })
      for (const name of names) {
        const marker = /^([0-9a-f]{64})\.([0-9a-f]{32})\.(?:owner|deleting)$/.exec(name)
        const aside = removing.exec(name)
        if (marker?.[2] !== owner && !temporary.test(name) && !aside) continue
        const file = path.join(root, name)
        const entry = lstatSync(file, { throwIfNoEntry: false })
        if (!entry) continue
        assertOwnPath(root, file, entry)
        if (marker?.[2] === owner) {
          const digest = `sha256:${marker[1]}`
          if (!keep.has(digest)) await this.remove(digest, [scope])
          else if (name.endsWith(".deleting")) {
            const target = markerFor(digest, scope)
            if (lstatSync(target, { throwIfNoEntry: false })) await rm(file, { force: true })
            else await rename(file, target)
          }
        }
        if (temporary.test(name)) await rm(file, { force: true })
        if (aside) {
          const digest = `sha256:${aside[1]}`
          const target = fileFor(digest)
          if (
            (keep.has(digest) || (await marked(digest))) &&
            !lstatSync(target, { throwIfNoEntry: false })
          )
            await rename(file, target)
          else await rm(file, { force: true })
        }
      }
    },

    /**
     * Drop the markers of these scopes, which belong to one repository, and
     * remove the bytes when no other repository marks them. A digest with no
     * file is already removed.
     */
    async remove(digest, scopes) {
      const target = fileFor(digest)
      const pending = []
      for (const scope of scopes) {
        const marker = markerFor(digest, scope)
        const deleting = marker.replace(/\.owner$/, ".deleting")
        const kind = lstatSync(marker, { throwIfNoEntry: false })
        if (kind) {
          assertOwnPath(root, marker, kind)
          const previous = lstatSync(deleting, { throwIfNoEntry: false })
          if (previous) {
            assertOwnPath(root, deleting, previous)
            await rm(deleting)
          }
          await rename(marker, deleting)
        }
        const unfinished = lstatSync(deleting, { throwIfNoEntry: false })
        if (unfinished) {
          assertOwnPath(root, deleting, unfinished)
          pending.push(deleting)
        }
      }
      if (!(await marked(digest))) {
        const existing = lstatSync(target, { throwIfNoEntry: false })
        if (existing) {
          assertOwnPath(root, target, existing)
          // A concurrent put leaves its marker before checking for the image.
          const owner = scopes.length ? ownerFor(scopes[0]) : "unscoped"
          const aside = path.join(
            root,
            `.${owner}.${digest.slice("sha256:".length)}.${randomBytes(8).toString("hex")}.removing`,
          )
          try {
            await rename(target, aside)
          } catch (error) {
            if (error.code !== "ENOENT") throw error
          }
          if (lstatSync(aside, { throwIfNoEntry: false })) {
            if (await marked(digest)) await rename(aside, target)
            else await rm(aside)
          }
        }
      }
      for (const marker of pending) await rm(marker, { force: true })
    },
  }
}

/**
 * For a hosted store, where the host keeps screenshot bytes in its own storage. The store
 * still checks each image and records its digest, but keeps no bytes, so a report with
 * screenshots needs an active screenshot consent grant the host recorded.
 */
export function createHostKeptScreenshotStore() {
  return {
    requiresGrant: true,
    putSync(bytes) {
      assertScreenshot(bytes)
      return screenshotDigest(bytes)
    },
    async put(bytes) {
      assertScreenshot(bytes)
      return screenshotDigest(bytes)
    },
    async read() {
      return null
    },
    async remove() {},
  }
}
