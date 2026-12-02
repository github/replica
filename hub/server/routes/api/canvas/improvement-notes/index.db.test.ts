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
    // The original request is read-only once saved.
    expect(
      (await save({ ...second, revision: 3, previous_revision: 2, body: "Different" })).status,
    ).toBe(422)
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
    // The extension matches notes to its current login, so a GitHub rename must not orphan them.
    await prisma.userProfile.updateMany({
      where: { login: "local-developer" },
      data: { login: "renamed-developer" },
    })
    await expect(extension.request(`${prototypeBase}/improvement_notes`)).resolves.toMatchObject({
      notes: [{ localId, author: { login: "renamed-developer" } }],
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
      [{ ...base, body: "Tighten\u0000spacing" }, 422],
      [
        {
          ...base,
          thread: {
            ...base.thread,
            messages: [{ id: randomUUID(), role: "author", body: "\ud800", status: "open" }],
          },
        },
        422,
      ],
      [{ ...base, body: "Approve\u202E.exe" }, 422],
      [{ ...base, anchor: { ...anchor, selectedText: "\ud83d" } }, 422],
      [{ ...base, thread: undefined }, 422],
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

function newNote(body: string, localId: string = randomUUID()) {
  return {
    local_id: localId,
    revision: 1,
    previous_revision: 0,
    build_number: 1,
    body,
    anchor,
    status: "open",
    deleted: false,
    thread: { originalStatus: "open", messages: [] },
  }
}

it("keeps each author's notes separate while the feed shows everyone's", async () => {
  await withCanvas(async ({ extension, raw, prototype, build, prototypeBase }) => {
    const mona = await prisma.user.create({
      data: { profile: { create: { provider: "local", login: "mona", name: "Mona" } } },
    })
    const sharedId = randomUUID()
    await prisma.improvementNote.create({
      data: {
        prototypeId: prototype.id,
        buildId: build.id,
        authorId: mona.id,
        authorLogin: "mona",
        authorName: "Mona",
        localId: sharedId,
        revision: 4,
        status: "open",
        body: "Mona's note",
        anchor,
        thread: { originalStatus: "open", messages: [] },
      },
    })
    function save(note: object) {
      return raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify(note),
      })
    }

    expect((await save(newNote("Mine first", sharedId))).status).toBe(200)
    const later = newNote("Mine later")
    expect((await save(later)).status).toBe(200)

    await expect(extension.request(`${prototypeBase}/improvement_notes`)).resolves.toEqual({
      notes: [
        expect.objectContaining({ localId: later.local_id, body: "Mine later" }),
        expect.objectContaining({ localId: sharedId, body: "Mine first", revision: 1 }),
      ],
    })
    const feed = (await extension.request(
      `${prototypeBase}/review_comments?improvement_notes=only`,
    )) as { comments: { body: string; viewerCanEdit: boolean; author: { login: string } }[] }
    expect(feed.comments).toHaveLength(3)
    expect(feed.comments).toContainEqual(
      expect.objectContaining({
        body: "Mona's note",
        viewerCanEdit: false,
        author: expect.objectContaining({ login: "mona" }) as unknown,
      }),
    )
  })
}, 30_000)

it("keeps a note on the prototype and successful Build it was saved for", async () => {
  await withCanvas(
    async ({ extension, raw, repository, prototype, repositoryBase, prototypeBase }) => {
      const sibling = await prisma.prototype.create({
        data: {
          repositoryId: repository.id,
          branchName: "prototype/sibling",
          name: "Sibling",
          registeredAt: new Date(),
        },
      })
      for (const [prototypeId, number, state] of [
        [sibling.id, 2, "successful"],
        [prototype.id, 3, "failed"],
      ] as const) {
        await prisma.build.create({
          data: {
            prototypeId,
            number,
            commitSha: "b".repeat(40),
            state,
            startedAt: new Date(),
            finishedAt: new Date(),
          },
        })
      }
      const siblingBase = `${repositoryBase}/prototypes/${String(sibling.canvasId)}`
      function save(base: string, note: object) {
        return raw(`${base}/improvement_notes`, { method: "POST", body: JSON.stringify(note) })
      }
      const note = newNote("Only on the sibling")

      expect((await save(prototypeBase, { ...note, build_number: 2 })).status).toBe(404)
      expect((await save(prototypeBase, { ...note, build_number: 3 })).status).toBe(404)
      expect((await save(siblingBase, { ...note, build_number: 2 })).status).toBe(200)
      await expect(extension.request(`${prototypeBase}/improvement_notes`)).resolves.toEqual({
        notes: [],
      })
      expect((await save(prototypeBase, { ...note, body: "Separate note" })).status).toBe(200)
      await expect(
        prisma.improvementNote.findMany({ select: { body: true }, orderBy: { createdAt: "asc" } }),
      ).resolves.toEqual([{ body: "Only on the sibling" }, { body: "Separate note" }])
    },
  )
}, 30_000)

it("accepts a retried deletion and later revisions that omit the Build number", async () => {
  await withCanvas(async ({ raw, prototypeBase }) => {
    function save(note: object) {
      return raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify(note),
      })
    }
    const first = newNote("Round the corners")
    expect((await save(first)).status).toBe(200)
    const second = {
      ...first,
      revision: 2,
      previous_revision: 1,
      build_number: undefined,
    }
    const updated = await save(second)
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({ revision: 2, buildNumber: 1 })

    // A deletion need not resend the conversation it clears.
    const deletion = {
      ...second,
      revision: 3,
      previous_revision: 2,
      deleted: true,
      thread: undefined,
    }
    expect((await save(deletion)).status).toBe(200)
    const retried = await save(deletion)
    expect(retried.status).toBe(200)
    expect(await retried.json()).toMatchObject({ revision: 3, body: null, deletedAt: timestamp })
  })
}, 30_000)

it("refuses to save a note for an unregistered prototype or a revoked connection", async () => {
  await withCanvas(async ({ raw, prototype, prototypeBase }) => {
    function save() {
      return raw(`${prototypeBase}/improvement_notes`, {
        method: "POST",
        body: JSON.stringify(newNote("Not saved")),
      })
    }
    await prisma.prototype.update({ where: { id: prototype.id }, data: { registeredAt: null } })
    expect((await save()).status).toBe(404)

    await prisma.prototype.update({
      where: { id: prototype.id },
      data: { registeredAt: new Date() },
    })
    await prisma.canvasGrant.updateMany({ data: { revokedAt: new Date() } })
    expect((await save()).status).toBe(401)
    expect(await prisma.improvementNote.count()).toBe(0)
  })
}, 30_000)
