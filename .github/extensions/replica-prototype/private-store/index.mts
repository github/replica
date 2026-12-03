import { randomBytes } from "node:crypto"
import { mkdir, open, readFile, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { setTimeout } from "node:timers/promises"

import { assertWindowsStoreAcl } from "../assert-windows-store-acl/index.mjs"
import { readErrorCode } from "../read-error-code/index.mjs"

export function createPrivateStore(directory: string) {
  const windows = process.platform === "win32"
  async function prepare(file?: string) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (windows) {
      await assertWindowsStoreAcl(directory, file ? { path: file, allowMissing: true } : undefined)
      return
    }
    if (((await stat(directory)).mode & 0o077) !== 0)
      throw new Error("Canvas credential directory is not private.")
  }
  async function read(name: string): Promise<unknown> {
    const file = path.join(directory, name)
    await prepare(file)
    try {
      if (!windows && ((await stat(file)).mode & 0o077) !== 0)
        throw new Error("Canvas credential file is not private.")
      return JSON.parse(await readFile(file, "utf8"))
    } catch (error) {
      if (readErrorCode(error) === "ENOENT") return null
      throw error
    }
  }
  async function remove(name: string) {
    try {
      await unlink(path.join(directory, name))
    } catch (error) {
      if (readErrorCode(error) !== "ENOENT") throw error
    }
  }
  return {
    read,
    remove,
    async write(name: string, value: unknown) {
      if (windows) await mkdir(directory, { recursive: true, mode: 0o700 })
      else await prepare()
      const temporary = `.${randomBytes(16).toString("hex")}.tmp`
      const file = path.join(directory, temporary)
      try {
        const handle = await open(file, "wx", 0o600)
        try {
          // Verify the empty file's inherited ACL before writing any private data.
          if (windows) await assertWindowsStoreAcl(directory, { path: file })
          await handle.writeFile(JSON.stringify(value))
        } finally {
          await handle.close()
        }
        await rename(file, path.join(directory, name))
      } finally {
        await remove(temporary)
      }
    },
    async lock<T>(name: string, action: () => T | Promise<T>): Promise<T> {
      await prepare()
      const lock = path.join(directory, `${name}.lock`)
      const deadline = Date.now() + 35_000
      while (true) {
        try {
          await mkdir(lock, { mode: 0o700 })
          break
        } catch (error) {
          if (readErrorCode(error) !== "EEXIST") throw error
        }
        const ownerReadError = await recoverLock(lock)
        if (Date.now() >= deadline)
          throw (
            ownerReadError ??
            new Error("Another canvas is updating this connection. Try again shortly.")
          )
        await setTimeout(50)
      }
      try {
        await writeFile(path.join(lock, "owner"), String(process.pid), {
          mode: 0o600,
        })
        return await action()
      } finally {
        await releaseLock(lock)
      }
    },
  }
}

async function releaseLock(lock: string) {
  try {
    await unlink(path.join(lock, "owner"))
  } catch (error) {
    if (readErrorCode(error) !== "ENOENT") throw error
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await rmdir(lock)
      return
    } catch (error) {
      if (readErrorCode(error) !== "ENOTEMPTY" || attempt >= 20) throw error
      await setTimeout(50)
    }
  }
}

async function recoverLock(lock: string): Promise<Error | undefined> {
  try {
    const observed = await stat(lock)
    let abandoned
    try {
      const owner = Number(await readFile(path.join(lock, "owner"), "utf8"))
      if (!Number.isSafeInteger(owner) || owner <= 0) {
        abandoned = Date.now() - (await stat(path.join(lock, "owner"))).mtimeMs > 60_000
      } else {
        try {
          process.kill(owner, 0)
          abandoned = false
        } catch (error) {
          if (readErrorCode(error) !== "ESRCH") throw error
          abandoned = true
        }
      }
    } catch (error) {
      const code = readErrorCode(error)
      // Windows can temporarily deny opening the owner file during lock handoff.
      if (
        process.platform === "win32" &&
        code === "EPERM" &&
        error instanceof Error &&
        "syscall" in error &&
        error.syscall === "open"
      )
        return error
      if (code !== "ENOENT") throw error
      abandoned = Date.now() - (await stat(lock)).mtimeMs > 60_000
    }
    if (!abandoned) return
    // Only one process can recover an abandoned lock; a live owner is never evicted.
    const reaper = path.join(lock, "reaper")
    try {
      await mkdir(reaper)
    } catch (error) {
      if (readErrorCode(error) !== "EEXIST") throw error
      if (Date.now() - (await stat(reaper)).mtimeMs > 60_000) await rmdir(reaper)
      return
    }
    if ((await stat(lock)).ino !== observed.ino) {
      await rmdir(path.join(lock, "reaper"))
      return
    }
    const retired = `${lock}.${randomBytes(16).toString("hex")}`
    await rename(lock, retired)
    await rm(retired, { recursive: true })
  } catch (error) {
    if (readErrorCode(error) !== "ENOENT" && readErrorCode(error) !== "EEXIST") throw error
  }
}
