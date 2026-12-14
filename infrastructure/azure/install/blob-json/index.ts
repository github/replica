import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { AzureInstallation } from "../types.ts"
import { privateDirectory } from "../../../installer/private-files/index.ts"

export interface BlobLocation {
  account: string
  container: string
  blob: string
}

// Small JSON documents in Blob storage with ETag-conditional writes, so concurrent writers never overwrite each other.
export function blobJson({ azure }: Pick<AzureInstallation, "azure">, location: BlobLocation) {
  const target = [
    "--account-name",
    location.account,
    "--container-name",
    location.container,
    "--name",
    location.blob,
    "--auth-mode",
    "login",
  ]
  async function withFile<T>(use: (path: string) => Promise<T>): Promise<T> {
    const prefix = join(tmpdir(), "replica-blob-")
    const directory =
      process.platform === "win32" ? `${prefix}${randomUUID()}` : await mkdtemp(prefix)
    if (process.platform === "win32") await privateDirectory(directory)
    try {
      return await use(join(directory, "document.json"))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  async function etag(): Promise<string | undefined> {
    const exists: unknown = JSON.parse(await azure("storage", "blob", "exists", ...target))
    if (
      typeof exists !== "object" ||
      exists === null ||
      !("exists" in exists) ||
      typeof exists.exists !== "boolean"
    )
      throw new Error(`Azure did not return valid metadata for ${location.blob}.`)
    if (!exists.exists) return undefined
    const value: unknown = JSON.parse(
      await azure("storage", "blob", "show", ...target, "--query", "properties.etag"),
    )
    if (typeof value !== "string" || !value)
      throw new Error(`Azure did not return a version for ${location.blob}.`)
    return value
  }
  return {
    location,
    etag,
    async read(): Promise<{ value: unknown; etag: string } | undefined> {
      const current = await etag()
      if (current === undefined) return undefined
      return withFile(async (path) => {
        // The condition makes the content and its version one consistent read.
        await azure(
          "storage",
          "blob",
          "download",
          ...target,
          "--file",
          path,
          "--if-match",
          current,
          "--no-progress",
        )
        let value: unknown
        try {
          value = JSON.parse(await readFile(path, "utf8"))
        } catch {
          throw new Error(
            `${location.blob} in ${location.account} is not valid JSON. It was not changed.`,
          )
        }
        return { value, etag: current }
      })
    },
    // expected: the version this run read, or undefined to create a document that must not exist yet.
    // Returns the new version when Azure reports it.
    async write(value: unknown, expected: string | undefined): Promise<string | undefined> {
      return withFile(async (path) => {
        await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" })
        const output = await azure(
          "storage",
          "blob",
          "upload",
          ...target,
          "--file",
          path,
          "--content-type",
          "application/json",
          "--no-progress",
          ...(expected === undefined
            ? ["--overwrite", "false"]
            : ["--overwrite", "true", "--if-match", expected]),
        )
        try {
          const result: unknown = JSON.parse(output)
          return typeof result === "object" &&
            result !== null &&
            "etag" in result &&
            typeof result.etag === "string"
            ? result.etag
            : undefined
        } catch {
          return undefined
        }
      })
    },
  }
}
