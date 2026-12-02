import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { withCanvas } from "../../../../../test/canvas/with-canvas"
import { prisma } from "../../../../integrations/prisma"

const anchor = {
  schemaVersion: 1,
  kind: "element",
  route: { pathname: "/checkout", search: "", hash: "" },
  selector: "#pay",
  accessibleName: "Pay now",
  tagName: "button",
  selectedText: "",
  rect: { x: 24, y: 120, width: 120, height: 40 },
  viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
  elementOffset: { x: 0.5, y: 0.5 },
}

const timestamp: unknown = expect.any(String)

it("backs up a note's revisions, accepts retries and keeps a deletion tombstone", async () => {
  await withCanvas(async ({ extension, raw, prototypeBase }) => {
    const { viewerId } = (await extension.request(
      "/api/canvas/prototype?branch=prototype%2Fexample",
    )) as { viewerId: number }
    const localId = randomUUID()
    const author = { id: viewerId, login: "local-developer", avatarUrl: null }
    const first = {
      local_id: localId,
      revision: 1,
      previous_revision: 0,
      build_number: 1,
      body: "Make the button bigger",
      anchor,
      status: "open",
      deleted: false,
      thread: { originalStatus: "open", originalAuthor: author, messages: [] },
    }
    function save(note: object) {
      return raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify(note),
      })
    }

    const created = await save(first)
    expect(created.status).toBe(200)
    expect(await created.json()).toMatchObject({
      kind: "improvement_note",
      localId,
      revision: 1,
      status: "open",
      buildNumber: 1,
      body: "Make the button bigger",
      anchor,
      thread: first.thread,
      deletedAt: null,
      author: { login: "local-developer", avatarUrl: null },
      viewerCanEdit: true,
    })
    expect((await save(first)).status).toBe(200)
    expect((await save({ ...first, body: "Different" })).status).toBe(409)

    const answer = {
      id: randomUUID(),
      role: "copilot",
      body: "Done",
      status: "ready",
      requestIds: [localId],
    }
    const second = {
      ...first,
      revision: 2,
      previous_revision: 1,
      status: "ready",
      thread: { ...first.thread, originalStatus: "ready", messages: [answer] },
    }
    expect((await save(second)).status).toBe(200)
    expect((await save({ ...second, revision: 3, previous_revision: 1 })).status).toBe(409)
    expect(
      (
        await save({
          ...second,
          revision: 3,
          previous_revision: 2,
          anchor: { ...anchor, selector: "#other" },
        })
      ).status,
    ).toBe(409)
    // Saved history only grows: removing the agent's answer is refused.
    expect(
      (
        await save({
          ...second,
          revision: 3,
          previous_revision: 2,
          thread: { ...second.thread, messages: [] },
        })
      ).status,
    ).toBe(422)

    const deleted = await save({ ...second, revision: 3, previous_revision: 2, deleted: true })
    expect(await deleted.json()).toMatchObject({
      revision: 3,
      deletedAt: timestamp,
      thread: null,
    })
    expect((await save({ ...second, revision: 4, previous_revision: 3 })).status).toBe(409)
    await expect(extension.request(`${prototypeBase}/improvement_notes`)).resolves.toMatchObject({
      notes: [{ localId, revision: 3, body: null }],
    })
  })
}, 30_000)

it("refuses notes that break the conversation rules", async () => {
  await withCanvas(async ({ extension, raw, prototypeBase }) => {
    const { viewerId } = (await extension.request(
      "/api/canvas/prototype?branch=prototype%2Fexample",
    )) as { viewerId: number }
    const localId = randomUUID()
    const base = {
      local_id: localId,
      revision: 1,
      previous_revision: 0,
      build_number: 1,
      body: "Tighten spacing",
      anchor,
      status: "open",
      deleted: false,
      thread: { originalStatus: "open", messages: [] },
    }
    for (const [note, status] of [
      [{ ...base, status: "ready" }, 422],
      [
        {
          ...base,
          thread: {
            ...base.thread,
            originalAuthor: { id: viewerId + 1, login: "mona", avatarUrl: null },
          },
        },
        422,
      ],
      [
        {
          ...base,
          thread: {
            ...base.thread,
            messages: [
              {
                id: randomUUID(),
                role: "copilot",
                body: "Done",
                status: "ready",
                requestIds: [randomUUID()],
              },
            ],
          },
        },
        422,
      ],
      [{ ...base, build_number: 9 }, 404],
      [{ ...base, revision: "1" }, 400],
    ] as const) {
      const response = await raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify(note),
      })
      expect(response.status).toBe(status)
    }
    expect(await prisma.improvementNote.count()).toBe(0)
  })
}, 30_000)

it("lets readers list but not save notes, and adds everyone's notes to the comment feeds", async () => {
  await withCanvas(
    async ({ extension, raw, permission, prototypeBase, repositoryBase, canvasPrototypeId }) => {
      const note = {
        local_id: randomUUID(),
        revision: 1,
        previous_revision: 0,
        build_number: 1,
        body: "Swap the hero image",
        anchor,
        status: "open",
        deleted: false,
        thread: { originalStatus: "open", messages: [] },
      }
      expect(
        (
          await raw(`${prototypeBase}/improvement_notes`, {
            method: "POST",
            body: JSON.stringify(note),
          })
        ).status,
      ).toBe(200)
      await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: { review_comment: { build_number: 1, body: "Later comment", anchor } },
      })

      const included = (await extension.request(
        `${prototypeBase}/review_comments?improvement_notes=include`,
      )) as {
        comments: { kind: string }[]
      }
      expect(included.comments.map(({ kind }) => kind)).toEqual(["root", "improvement_note"])
      await expect(
        extension.request(`${prototypeBase}/review_comments?improvement_notes=only`),
      ).resolves.toMatchObject({
        comments: [{ kind: "improvement_note", body: "Swap the hero image" }],
      })
      await expect(
        extension.request(`${repositoryBase}/review_comments?improvement_notes=only`),
      ).resolves.toMatchObject({
        comments: [{ kind: "improvement_note", prototype: { id: canvasPrototypeId } }],
      })
      await expect(extension.request(`${prototypeBase}/review_comments`)).resolves.toMatchObject({
        comments: [{ kind: "root" }],
      })

      permission.value = "read"
      await expect(extension.request(`${prototypeBase}/improvement_notes`)).resolves.toMatchObject({
        notes: [{ viewerCanEdit: false }],
      })
      const denied = await raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify({ ...note, local_id: randomUUID() }),
      })
      expect(denied.status).toBe(403)
      expect(await prisma.improvementNote.count()).toBe(1)
    },
  )
}, 30_000)
