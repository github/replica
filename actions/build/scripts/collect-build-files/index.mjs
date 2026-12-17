import { lstat, opendir } from "node:fs/promises"
import path from "node:path"

import { formatBytes } from "../format-bytes/index.mjs"
import { validateOutputPath } from "../validate-output-path/index.mjs"

function busiestFolders(files) {
  const counts = new Map()
  for (const file of files) {
    const folder = file.path.includes("/") ? `${file.path.split("/")[0]}/` : "(top level)"
    counts.set(folder, (counts.get(folder) ?? 0) + 1)
  }
  return [...counts]
    .sort((left, right) => right[1] - left[1] || (left[0] < right[0] ? -1 : 1))
    .slice(0, 5)
    .map(
      ([folder, count]) =>
        `  ${String(count).padStart(6)} ${count === 1 ? "file " : "files"}  ${folder}`,
    )
}

/**
 * Adds files from one directory to the list after checking entry count, paths, and
 * per-file size. The caller checks the total once every file has been counted.
 */
export async function collectBuildFiles(directory, state, parentPath = "") {
  const handle = await opendir(directory)

  for await (const entry of handle) {
    const relativePath = parentPath ? `${parentPath}/${entry.name}` : entry.name
    const absolutePath = path.join(directory, entry.name)
    const details = await lstat(absolutePath)
    state.entries += 1

    if (state.entries > state.limits.maxEntries) {
      throw new Error(
        [
          `Build output in "${state.outputDirectory}" has more than ${state.limits.maxEntries.toLocaleString("en-US")} files and folders.`,
          "Folders with the most files counted so far:",
          ...busiestFolders(state.files),
          `Check that "${state.outputDirectory}" contains only the built app, not dependencies or source files.`,
        ].join("\n"),
      )
    }

    validateOutputPath(relativePath, state.seenPaths, state.limits.maxPathDepth)

    if (details.isDirectory()) {
      await collectBuildFiles(absolutePath, state, relativePath)
      continue
    }

    if (!details.isFile()) {
      throw new Error(
        `Build output may contain only files and directories. Remove this unsupported entry: ${relativePath}`,
      )
    }

    if (details.size > state.limits.maxFileBytes) {
      throw new Error(
        `Build output file ${relativePath} is ${formatBytes(details.size)}, more than the ${formatBytes(state.limits.maxFileBytes)} Hub accepts for one file. Compress or split it, or load it from another host.`,
      )
    }

    state.totalBytes += details.size
    state.files.push({ path: relativePath, bytes: details.size })
  }
}
