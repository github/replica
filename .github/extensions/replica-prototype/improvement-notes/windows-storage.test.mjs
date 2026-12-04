import assert from "node:assert/strict"
import path from "node:path"
import { it } from "node:test"

import {
  createWindowsTestDirectory,
  setWindowsAcl,
} from "../private-store/windows-test-directory.mjs"
import { withContext } from "../test-support/with-context/index.mjs"
import { createImprovementNotes } from "./index.mjs"

const windows = process.platform === "win32"
const body = "Clarify the Save button"

function openNotes(context, directory) {
  return createImprovementNotes(
    () => context,
    { send: async () => assert.fail("Saving local notes must not send a Copilot request.") },
    async () => null,
    { directory },
  )
}

async function saveNote(notes) {
  const { identity, revision } = await notes.load()
  return notes.save({
    identity,
    revision,
    operation: "create",
    body,
    anchor: {
      schemaVersion: 1,
      kind: "element",
      route: { pathname: "/settings", search: "", hash: "" },
      selector: "#save",
      accessibleName: "Save",
      tagName: "button",
      selectedText: "",
      rect: { x: 20, y: 30, width: 100, height: 32 },
      viewport: { width: 960, height: 560, scrollX: 0, scrollY: 0 },
      elementOffset: { x: 0.5, y: 0.5 },
    },
  })
}

it("saves and reopens Windows notes in a private local profile", { skip: !windows }, async (t) => {
  const { directory: profile } = await createWindowsTestDirectory(t)
  const directory = path.join(profile, "notes")
  await withContext(async (context) => {
    await saveNote(openNotes(context, directory))

    const reopened = await openNotes(context, directory).load()
    assert.deepEqual(
      reopened.notes.map((note) => note.body),
      [body],
    )
  })
})

it("refuses a Windows notes file granting Everyone read access", { skip: !windows }, async (t) => {
  const { directory: profile } = await createWindowsTestDirectory(t)
  const directory = path.join(profile, "notes")
  await withContext(async (context) => {
    const { identity } = await saveNote(openNotes(context, directory))
    await setWindowsAcl(path.join(directory, `${identity}.json`), "/grant", "*S-1-1-0:R")

    await assert.rejects(openNotes(context, directory).load(), /file is not private/)
  })
})
