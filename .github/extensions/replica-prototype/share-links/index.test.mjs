import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { createShareLinks } from "./index.mjs"

const shareId = "12345678-1234-4234-8234-123456789abc"
const otherId = "12345678-1234-4234-8234-123456789def"
const readerOrigin = "https://reader.example"
const link = {
  id: shareId,
  url: `https://replica.example/shared/${shareId}`,
  buildNumber: 2,
  label: "Review",
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  createdAt: "2026-10-05T07:00:00Z",
  createdBy: { login: "octocat", name: null },
  viewerCanRevoke: true,
  status: "active",
  hasPassword: false,
}

function fixture() {
  const calls = []
  const opened = []
  let checkout = {
    repository: "github/prototype",
    branch: "prototype/welcome",
  }
  let prototype = {
    id: 1,
    repositoryId: 2001,
    branch: checkout.branch,
    canManageShareLinks: true,
    published: true,
    build: { number: 2 },
  }
  function defaultResponse(route, options) {
    return route.startsWith("/api/canvas/prototype?")
      ? prototype
      : options.method === "POST"
        ? link
        : options.method === "DELETE"
          ? { status: "revoked" }
          : { shareLinks: [link], hasMore: false, nextCursor: null }
  }
  let respond = defaultResponse
  const savedPreferences = new Map()
  const preferences = {
    read: async (identity) => savedPreferences.get(identity) ?? false,
    write: async (identity, included) => {
      savedPreferences.set(identity, included)
    },
    readFullScreenPreview: async () => savedPreferences.get("full-screen-preview") ?? true,
    writeFullScreenPreview: async (fullScreenPreview) => {
      savedPreferences.set("full-screen-preview", fullScreenPreview)
    },
  }
  const hub = {
    origin: "https://replica.example",
    checkout: async () => checkout,
    request: async (route, options) => {
      calls.push({ route, ...options })
      options.connectionScope.identity ||= "test-connection"
      return respond(route, options)
    },
  }
  const sharing = createShareLinks(
    async () => hub,
    async (url) => {
      opened.push(url)
      return { ok: true }
    },
    preferences,
  )
  return {
    sharing,
    calls,
    opened,
    hub,
    preferences,
    reopen: () =>
      createShareLinks(
        async () => hub,
        async () => ({ ok: true }),
        preferences,
      ),
    changeCheckout: (value) => {
      checkout = value
    },
    changePrototype: (value) => {
      prototype = { ...prototype, ...value }
    },
    respond: (value = defaultResponse) => {
      respond = value
    },
  }
}

describe("createShareLinks()", () => {
  it("uses the Hub expiration policy without dispatching disallowed creation", async () => {
    const f = fixture()
    f.changePrototype({
      shareLinkExpirationOptions: ["one_day", "seven_days"],
    })
    const context = await f.sharing("context")
    assert.deepEqual(context.prototype.shareLinkExpirationOptions, ["one_day", "seven_days"])
    for (const expiration of ["never", "thirty_days"]) {
      await assert.rejects(
        f.sharing("create", {
          target: context.target,
          buildNumber: 2,
          label: "Review",
          expiration,
        }),
        { statusCode: 422 },
      )
    }
    assert.equal(f.calls.length, 1)
    for (const expiration of ["one_day", "seven_days"]) {
      await f.sharing("create", {
        target: context.target,
        buildNumber: 2,
        label: "Review",
        expiration,
      })
      assert.equal(f.calls.at(-1).body.share_link.expiration, expiration)
    }
  })

  for (const options of [null, [], ["later"], ["seven_days", "seven_days"]]) {
    it(`rejects malformed Hub expiration options ${JSON.stringify(options)}`, async () => {
      const f = fixture()
      f.changePrototype({ shareLinkExpirationOptions: options })
      await assert.rejects(f.sharing("context"), {
        statusCode: 502,
        message: "Hub returned an invalid share-link expiration policy.",
      })
      assert.equal(f.calls.length, 1)
    })
  }

  it("forgets links and pending verification after creator access changes without disabling sharing", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    await f.sharing("list", { target })
    f.respond(() => {
      throw Object.assign(new Error("Verify with GitHub"), {
        statusCode: 403,
        code: "fresh_authorization_required",
        authorization: {
          url: "https://replica.example/authorization/12345678-1234-1234-1234-123456789abc",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      })
    })
    await assert.rejects(
      f.sharing("create", {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "never",
      }),
      { code: "fresh_authorization_required" },
    )
    f.respond(() => {
      throw Object.assign(new Error("Repository access changed"), {
        statusCode: 403,
        code: "creator_access_changed",
      })
    })
    await assert.rejects(
      f.sharing("create", {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "seven_days",
      }),
      { code: "creator_access_changed" },
    )
    await assert.rejects(f.sharing("open", { target, id: link.id }), {
      statusCode: 404,
    })
    await assert.rejects(f.sharing("authorize", { target }), {
      statusCode: 410,
    })
    assert.deepEqual(f.opened, [])
    f.respond(() => ({
      shareLinks: [link],
      hasMore: false,
      nextCursor: null,
    }))
    assert.deepEqual((await f.sharing("list", { target })).shareLinks, [link])
  })

  it("projects deployment-disabled policy without dispatching creation or opening a browser", async () => {
    const f = fixture()
    f.changePrototype({ publicSharingEnabled: false })
    const { target } = await f.sharing("context")
    await assert.rejects(
      f.sharing("create", {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "never",
      }),
      { statusCode: 403, code: "public_sharing_disabled" },
    )
    assert.equal(f.calls.length, 1)
    assert.deepEqual(f.opened, [])
  })

  it("forgets retrieved links after a policy denial and requires a new context", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    await f.sharing("list", { target })
    f.respond(() => {
      throw Object.assign(new Error("Sharing disabled"), {
        statusCode: 403,
        code: "public_sharing_disabled",
      })
    })
    await assert.rejects(f.sharing("list", { target }), {
      code: "public_sharing_disabled",
    })
    await assert.rejects(f.sharing("open", { target, id: link.id }), {
      code: "public_sharing_disabled",
    })
    assert.deepEqual(f.opened, [])
  })

  it("clears cached links and rejects a late page after a share-list 404", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    const page = await f.sharing("list", { target })
    assert.deepEqual(page.shareLinks, [link])

    let finish
    const delayed = new Promise((resolve) => {
      finish = resolve
    })
    f.respond(() => delayed)
    const reading = f.sharing("list", { target })
    await new Promise((resolve) => setImmediate(resolve))
    f.respond(() => {
      throw Object.assign(new Error("Canvas repository or prototype was not found."), {
        statusCode: 404,
      })
    })
    await assert.rejects(f.sharing("list", { target }), { statusCode: 404 })

    const rejected = assert.rejects(reading, { code: "stale_share_target" })
    finish(page)
    await rejected
    f.respond()
    await assert.rejects(f.sharing("open", { target, id: link.id }), { statusCode: 404 })
    assert.deepEqual(f.opened, [])
  })

  for (const [action, message] of [
    ["create", "Choose a successful local Build with an available preview."],
    ["delete", "Active share link not found."],
  ]) {
    it(`clears cached links after an ambiguous ${action} 404 until a fresh list`, async () => {
      const f = fixture()
      const { target } = await f.sharing("context")
      const other = { ...link, id: otherId, url: `${f.hub.origin}/shared/${otherId}` }
      f.respond(() => ({ shareLinks: [link, other], hasMore: false, nextCursor: null }))
      await f.sharing("list", { target })
      f.respond(() => {
        throw Object.assign(new Error(message), { statusCode: 404 })
      })
      const input =
        action === "create"
          ? { target, buildNumber: 2, label: "New review", expiration: "seven_days" }
          : { target, id: otherId }
      await assert.rejects(f.sharing(action, input), { statusCode: 404, message })

      f.respond()
      const selected = { target, id: link.id }
      await assert.rejects(f.sharing("open", selected), { statusCode: 404 })
      assert.deepEqual(f.opened, [])
      await f.sharing("list", { target })
      await f.sharing("open", selected)
      assert.deepEqual(f.opened, [link.url])
      assert.equal(
        f.calls.filter(({ method }) => method === "POST" || method === "DELETE").length,
        1,
      )
    })
  }

  for (const denial of [
    "disabled prototype",
    "public_sharing_disabled",
    "public_sharing_changed",
    "creator_access_changed",
  ]) {
    it(`rejects an older list after ${denial} without restoring URLs or challenges`, async () => {
      const f = fixture()
      const { target } = await f.sharing("context")
      await f.sharing("list", { target })
      f.respond(() => {
        throw Object.assign(new Error("Verify with GitHub"), {
          statusCode: 403,
          code: "fresh_authorization_required",
          authorization: {
            url: "https://replica.example/authorization/12345678-1234-1234-1234-123456789abc",
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        })
      })
      await assert.rejects(
        f.sharing("create", {
          target,
          buildNumber: 2,
          label: "Review",
          expiration: "never",
        }),
        { code: "fresh_authorization_required" },
      )
      let finish
      const page = new Promise((resolve) => {
        finish = resolve
      })
      f.respond((route) => {
        if (!route.startsWith("/api/canvas/prototype?")) return page
        if (denial === "disabled prototype")
          return {
            id: 1,
            canManageShareLinks: true,
            publicSharingEnabled: false,
          }
        throw Object.assign(new Error("Sharing access changed"), {
          statusCode: 403,
          code: denial,
        })
      })
      const reading = f.sharing("list", { target })
      const rejected = assert.rejects(reading, { code: "stale_share_target" })
      await new Promise((resolve) => setImmediate(resolve))
      await assert.rejects(f.sharing("open", { target, id: link.id }), {
        code: denial === "disabled prototype" ? "public_sharing_disabled" : denial,
      })
      finish({ shareLinks: [link], hasMore: false, nextCursor: null })
      await rejected
      const disabled = ["disabled prototype", "public_sharing_disabled"].includes(denial)
      await assert.rejects(f.sharing("open", { target, id: link.id }), {
        statusCode: disabled ? 403 : 404,
      })
      await assert.rejects(f.sharing("authorize", { target }), {
        statusCode: disabled ? 403 : 410,
      })
      assert.deepEqual(f.opened, [])
    })
  }

  it("rejects an older authorization challenge after a creator denial", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    let denyCreation
    const challenge = new Promise((_, reject) => {
      denyCreation = reject
    })
    f.respond((_, options) => {
      if (options.method === "POST") return challenge
      throw Object.assign(new Error("Repository access changed"), {
        statusCode: 403,
        code: "creator_access_changed",
      })
    })
    const creation = f.sharing("create", {
      target,
      buildNumber: 2,
      label: "Review",
      expiration: "never",
    })
    const rejected = assert.rejects(creation, { code: "stale_share_target" })
    await new Promise((resolve) => setImmediate(resolve))
    await assert.rejects(f.sharing("list", { target }), {
      code: "creator_access_changed",
    })
    denyCreation(
      Object.assign(new Error("Verify with GitHub"), {
        statusCode: 403,
        code: "fresh_authorization_required",
        authorization: {
          url: "https://replica.example/authorization/12345678-1234-1234-1234-123456789abc",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      }),
    )
    await rejected
    await assert.rejects(f.sharing("authorize", { target }), {
      statusCode: 410,
    })
    assert.deepEqual(f.opened, [])
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
  })

  it("requires a fresh list when creation completes after an access denial", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    let finish
    const response = new Promise((resolve) => {
      finish = resolve
    })
    f.respond((_, options) => {
      if (options.method === "POST") return response
      throw Object.assign(new Error("Repository access changed"), {
        statusCode: 403,
        code: "creator_access_changed",
      })
    })
    const input = {
      target,
      buildNumber: 2,
      label: "Review",
      expiration: "seven_days",
    }
    const creation = f.sharing("create", input)
    const rejected = assert.rejects(creation, {
      code: "share_delivery_unknown",
    })
    await new Promise((resolve) => setImmediate(resolve))
    await assert.rejects(f.sharing("list", { target }), {
      code: "creator_access_changed",
    })
    finish(link)
    await rejected
    await assert.rejects(f.sharing("create", input), {
      code: "share_delivery_unknown",
    })
    await assert.rejects(f.sharing("open", { target, id: link.id }), {
      statusCode: 404,
    })
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
    assert.deepEqual(f.opened, [])
    f.respond(() => ({ shareLinks: [], hasMore: false, nextCursor: null }))
    await f.sharing("list", { target })
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
  })

  for (const denial of ["creator_access_changed", "public_sharing_changed"]) {
    it(`requires a fresh list when a dispatched creation times out after ${denial}`, async () => {
      const f = fixture()
      const { target } = await f.sharing("context")
      let rejectCreation
      const response = new Promise((_, reject) => {
        rejectCreation = reject
      })
      f.respond((_, options) => {
        if (options.method === "POST") return response
        throw Object.assign(new Error("Sharing access changed"), {
          statusCode: 403,
          code: denial,
        })
      })
      const input = {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "seven_days",
      }
      const creation = f.sharing("create", input)
      const rejected = assert.rejects(creation, {
        code: "share_delivery_unknown",
      })
      await new Promise((resolve) => setImmediate(resolve))
      await assert.rejects(f.sharing("list", { target }), { code: denial })
      rejectCreation(
        Object.assign(new Error("Timed out"), {
          deliveryPhase: "after_dispatch",
        }),
      )
      await rejected
      await assert.rejects(f.sharing("create", input), {
        code: "share_delivery_unknown",
      })
      assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
      f.respond(() => ({ shareLinks: [], hasMore: false, nextCursor: null }))
      await f.sharing("list", { target })
      assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
      f.respond(() => link)
      assert.deepEqual(await f.sharing("create", input), link)
      assert.equal(f.calls.filter((call) => call.method === "POST").length, 2)
      assert.deepEqual(f.opened, [])
    })
  }

  for (const action of ["open", "authorize"]) {
    it(`forgets links and challenges when sharing is disabled before ${action}`, async () => {
      const f = fixture()
      const { target } = await f.sharing("context")
      await f.sharing("list", { target })
      f.respond((route, options) => {
        if (options.method === "POST")
          throw Object.assign(new Error("Verify with GitHub"), {
            statusCode: 403,
            code: "fresh_authorization_required",
            authorization: {
              url: "https://replica.example/authorization/12345678-1234-1234-1234-123456789abc",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          })
        return {
          id: 1,
          canManageShareLinks: true,
          publicSharingEnabled: false,
        }
      })
      if (action === "authorize")
        await assert.rejects(
          f.sharing("create", {
            target,
            buildNumber: 2,
            label: "Review",
            expiration: "never",
          }),
          { code: "fresh_authorization_required" },
        )
      await assert.rejects(f.sharing(action, { target, id: link.id }), {
        code: "public_sharing_disabled",
      })
      const count = f.calls.length
      await assert.rejects(f.sharing("list", { target }), {
        code: "public_sharing_disabled",
      })
      assert.equal(f.calls.length, count)
      assert.deepEqual(f.opened, [])
    })
  }
  it("remembers the local choice across new sharing instances without changing Hub records", async () => {
    const f = fixture()
    const context = await f.sharing("context")
    assert.equal(context.controlSettingsIncluded, false)
    assert.deepEqual(
      await f.sharing("controls-preference", {
        target: context.target,
        included: true,
      }),
      { included: true },
    )
    assert.equal(f.calls.length, 1)
    const reopened = f.reopen()
    const fresh = await reopened("context")
    assert.equal(fresh.controlSettingsIncluded, true)
    f.changePrototype({ id: 2 })
    assert.equal((await reopened("context")).controlSettingsIncluded, false)
    f.changePrototype({ id: 1 })
    const original = await reopened("context")
    await reopened("controls-preference", {
      target: original.target,
      included: false,
    })
    assert.equal((await f.reopen()("context")).controlSettingsIncluded, false)
    assert.ok(f.calls.every((call) => !call.method))
  })

  it("restores the full-screen preview choice when the canvas reopens", async () => {
    const f = fixture()
    const context = await f.sharing("context")
    assert.equal(context.fullScreenPreview, true)
    assert.deepEqual(
      await f.sharing("preview-preference", { target: context.target, fullScreenPreview: false }),
      { fullScreenPreview: false },
    )
    f.changePrototype({ id: 2 })
    assert.equal((await f.reopen()("context")).fullScreenPreview, false)
    await assert.rejects(
      f.sharing("preview-preference", { target: context.target, fullScreenPreview: "no" }),
      { statusCode: 422 },
    )
    f.preferences.readFullScreenPreview = async () => {
      throw new Error("unreadable")
    }
    const fallback = await f.reopen()("context")
    assert.equal(fallback.fullScreenPreview, true)
    assert.match(fallback.fullScreenPreviewError, /could not be read/)
    assert.ok(f.calls.every((call) => !call.method))
  })

  for (const mode of ["reader", "sharing disabled"]) {
    it(`saves internal sharing preferences for ${mode} without granting public sharing`, async () => {
      const f = fixture()
      f.changePrototype(
        mode === "reader" ? { canManageShareLinks: false } : { publicSharingEnabled: false },
      )
      const { target } = await f.sharing("context")
      assert.deepEqual(await f.sharing("controls-preference", { target, included: true }), {
        included: true,
      })
      const reopened = f.reopen()
      const context = await reopened("context")
      assert.equal(context.controlSettingsIncluded, true)
      for (const action of ["list", "create", "delete", "open", "authorize"])
        await assert.rejects(reopened(action, { target: context.target }), {
          statusCode: 403,
        })
      await reopened("controls-preference", {
        target: context.target,
        included: false,
      })
      assert.equal((await f.reopen()("context")).controlSettingsIncluded, false)
      assert.ok(f.calls.every((call) => call.route.startsWith("/api/canvas/prototype?")))
      assert.deepEqual(f.opened, [])

      f.changeCheckout({
        repository: "github/prototype",
        branch: "prototype/changed",
      })
      await assert.rejects(f.sharing("controls-preference", { target, included: true }), {
        code: "stale_share_target",
      })
    })
  }

  it("validates checkbox values and rejects expired or changed targets before saving", async () => {
    const f = fixture()
    const context = await f.sharing("context")
    for (const included of ["true", 1, null, {}])
      await assert.rejects(f.sharing("controls-preference", { target: context.target, included }), {
        statusCode: 422,
      })
    const write = f.preferences.write
    const writes = []
    f.preferences.write = async (...args) => {
      writes.push(args)
      await write(...args)
    }
    await assert.rejects(f.sharing("controls-preference", { target: "expired", included: true }), {
      code: "stale_share_target",
    })
    f.changeCheckout({
      repository: "github/prototype",
      branch: "prototype/changed",
    })
    await assert.rejects(
      f.sharing("controls-preference", {
        target: context.target,
        included: true,
      }),
      { code: "stale_share_target" },
    )
    assert.deepEqual(writes, [])
  })

  it("surfaces preference read and write failures without blocking ordinary link reads", async () => {
    const f = fixture()
    f.preferences.read = async () => {
      throw new Error("Unreadable")
    }
    f.preferences.write = async () => {
      throw new Error("Unwritable")
    }
    const context = await f.sharing("context")
    assert.equal(context.controlSettingsIncluded, false)
    assert.match(context.controlSettingsError, /could not be read/)
    assert.deepEqual((await f.sharing("list", { target: context.target })).shareLinks, [link])
    await assert.rejects(
      f.sharing("controls-preference", {
        target: context.target,
        included: true,
      }),
      { statusCode: 500, message: /could not be saved/ },
    )
  })

  it("adds bounded control settings only to the verified cached public URL", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    await f.sharing("list", { target })
    const query = new URLSearchParams({
      "rc.page.title": JSON.stringify("Configured"),
    }).toString()
    await f.sharing("open", { target, id: shareId, controlsQuery: query })
    assert.equal(f.opened[0], `${link.url}?${query}`)
    await f.sharing("open", { target, id: shareId })
    assert.equal(f.opened[1], link.url)
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 0)
    f.changePrototype({ canManageShareLinks: false })
    await assert.rejects(f.sharing("open", { target, id: shareId, controlsQuery: query }), {
      statusCode: 403,
    })
    assert.equal(f.opened.length, 2)
  })

  for (const [outcome, refreshed, canOpen] of [
    ["opens after an equivalent refresh", [{ ...link }], true],
    [
      "does not open after the destination changes",
      [{ ...link, url: `${readerOrigin}/s/${shareId}` }],
      false,
    ],
    [
      "does not open after the expiry changes",
      [{ ...link, expiresAt: new Date(Date.parse(link.expiresAt) - 3_600_000).toISOString() }],
      false,
    ],
    [
      "does not open after revocation starts",
      [{ ...link, status: "revoking", viewerCanRevoke: false }],
      false,
    ],
    ["does not open after the link is removed", [], false],
  ]) {
    it(`${outcome} during the Open permission check`, async () => {
      const f = fixture()
      f.changePrototype({ publicShareOrigin: readerOrigin })
      const { target, prototype } = await f.sharing("context")
      await f.sharing("list", { target })

      let finish
      const permission = new Promise((resolve) => {
        finish = resolve
      })
      f.respond((route) =>
        route.startsWith("/api/canvas/prototype?")
          ? permission
          : { shareLinks: refreshed, hasMore: false, nextCursor: null },
      )
      const opening = f.sharing("open", { target, id: link.id })
      await new Promise((resolve) => setImmediate(resolve))
      assert.match(f.calls.at(-1).route, /^\/api\/canvas\/prototype\?/)
      await f.sharing("list", { target })
      finish(prototype)

      if (canOpen) assert.deepEqual(await opening, { opened: true })
      else await assert.rejects(opening)
      assert.deepEqual(f.opened, canOpen ? [link.url] : [])
    })
  }

  it("opens an unchanged second-page link while only the first page has refreshed", async () => {
    const f = fixture()
    const { target, prototype } = await f.sharing("context")
    const older = { ...link, id: otherId, url: `${f.hub.origin}/shared/${otherId}`, buildNumber: 1 }
    const first = { shareLinks: [link], hasMore: true, nextCursor: "next-page" }
    const second = { shareLinks: [older], hasMore: false, nextCursor: null }
    const permission = Promise.withResolvers()
    f.respond((route) => {
      if (route.startsWith("/api/canvas/prototype?")) return permission.promise
      return new URL(route, f.hub.origin).searchParams.has("cursor") ? second : first
    })
    await f.sharing("list", { target })
    await f.sharing("list", { target, cursor: first.nextCursor })

    const opening = f.sharing("open", { target, id: older.id })
    await new Promise((resolve) => setImmediate(resolve))
    assert.match(f.calls.at(-1).route, /^\/api\/canvas\/prototype\?/)
    const refreshed = await f.sharing("list", { target })
    permission.resolve(prototype)
    assert.deepEqual(await opening, { opened: true })
    assert.deepEqual(f.opened, [older.url])

    assert.deepEqual(await f.sharing("list", { target, cursor: refreshed.nextCursor }), second)
  })

  it("rejects an old reader Open and page when Hub stops advertising a reader", async () => {
    const f = fixture()
    f.changePrototype({ publicSharingEnabled: true, publicShareOrigin: readerOrigin })
    const { target } = await f.sharing("context")
    const readerLink = { ...link, id: otherId, url: `${readerOrigin}/s/${otherId}` }
    const cursor = "old-reader-page"
    f.respond(() => ({
      shareLinks: [readerLink],
      hasMore: true,
      nextCursor: cursor,
      publicShareOrigin: readerOrigin,
    }))
    await f.sharing("list", { target })

    const delayedPage = Promise.withResolvers()
    f.respond(() => delayedPage.promise)
    const reading = f.sharing("list", { target, cursor })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(new URL(f.calls.at(-1).route, f.hub.origin).searchParams.get("cursor"), cursor)

    f.changePrototype({ publicShareOrigin: null, shareLinkPasswordRequirement: null })
    f.respond()
    await assert.rejects(f.sharing("open", { target, id: readerLink.id }), {
      code: "share_reader_origin_changed",
      statusCode: 409,
    })
    await assert.rejects(f.sharing("open", { target, id: readerLink.id }))
    assert.deepEqual(f.opened, [])
    const callsBeforeStaleCursor = f.calls.length
    await assert.rejects(f.sharing("list", { target, cursor }), { statusCode: 409 })
    assert.equal(f.calls.length, callsBeforeStaleCursor)

    const drained = {
      shareLinks: [link],
      hasMore: false,
      nextCursor: null,
      shareLinkPasswordRequirement: null,
    }
    f.respond(() => ({ ...drained, publicShareOrigin: null }))
    assert.deepEqual(await f.sharing("list", { target }), drained)
    const rejected = assert.rejects(reading, { code: "stale_share_target" })
    const lateId = "12345678-1234-4234-8234-123456789fed"
    delayedPage.resolve({
      shareLinks: [{ ...readerLink, id: lateId, url: `${readerOrigin}/s/${lateId}` }],
      hasMore: false,
      nextCursor: null,
      publicShareOrigin: readerOrigin,
    })
    await rejected
    f.respond()
    assert.deepEqual(await f.sharing("delete", { target, id: link.id }), { status: "revoked" })
  })

  it("rejects foreign destinations, unrelated parameters, duplicates and oversized control suffixes", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    await f.sharing("list", { target })
    for (const controlsQuery of [
      "https://evil.example/",
      "return_path=https://evil.example/",
      "rc.page.title=one&rc.page.title=two",
      "rc.__proto__.title=value",
      `rc.page.title=${"x".repeat(8192)}`,
      {},
    ])
      await assert.rejects(f.sharing("open", { target, id: shareId, controlsQuery }), {
        statusCode: 422,
      })
    assert.deepEqual(f.opened, [])
  })

  it("opens a challenged check only on request and never replays creation", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    const authorization = {
      url: "https://replica.example/authorization/12345678-1234-1234-1234-123456789abc",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }
    f.respond((route, options) => {
      if (options.method === "POST")
        throw Object.assign(new Error("Verify with GitHub"), {
          statusCode: 403,
          code: "fresh_authorization_required",
          authorization,
        })
      return { id: 1, canManageShareLinks: true }
    })
    await assert.rejects(
      f.sharing("create", {
        target,
        label: "Review",
        buildNumber: 2,
        expiration: "never",
      }),
      { code: "fresh_authorization_required" },
    )
    assert.deepEqual(f.opened, [])
    assert.deepEqual(await f.sharing("authorize", { target }), {
      opened: true,
    })
    assert.deepEqual(f.opened, [authorization.url])
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
    f.changeCheckout({
      repository: "github/prototype",
      branch: "prototype/changed",
    })
    await assert.rejects(f.sharing("authorize", { target }), {
      code: "stale_share_target",
    })
    assert.equal(f.opened.length, 1)
  })

  it("opens with a read only, pins the Build, and preserves the exact create contract", async () => {
    const f = fixture()
    const context = await f.sharing("context")
    assert.equal(f.calls.length, 1)
    assert.equal(f.calls[0].method, undefined)
    assert.ok(!f.calls[0].interactive)
    assert.ok(!f.calls[0].route.includes("registration"))
    f.changePrototype({ build: { number: 3 } })
    assert.deepEqual(
      await f.sharing("create", {
        target: context.target,
        buildNumber: 2,
        label: "  Review  ",
        expiration: "never",
      }),
      link,
    )
    const create = f.calls.at(-1)
    assert.deepEqual(create.body, {
      share_link: { build_number: 2, label: "Review", expiration: "never" },
    })
    assert.equal(create.method, "POST")
    assert.equal(create.interactive, true)
    assert.deepEqual(create.expectedTarget, {
      repository: "github/prototype",
      branch: "prototype/welcome",
    })
    assert.equal(create.connectionScope.identity, "test-connection")
  })

  it("creates a link for the chosen listed Build and rejects it after it becomes unavailable", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    const page = { shareLinks: [], hasMore: false, nextCursor: null, shareableBuilds: [2, 1] }
    f.respond((_route, options) => (options.method === "POST" ? { ...link, buildNumber: 1 } : page))
    assert.deepEqual((await f.sharing("list", { target })).shareableBuilds, [2, 1])
    const input = { target, buildNumber: 1, label: "Review", expiration: "seven_days" }
    await f.sharing("create", input)
    assert.equal(f.calls.at(-1).body.share_link.build_number, 1)
    f.respond(() => ({ ...page, shareableBuilds: [] }))
    await f.sharing("list", { target })
    await assert.rejects(f.sharing("create", input), { statusCode: 422 })
    assert.equal(f.calls.filter(({ method }) => method === "POST").length, 1)
  })

  it("forwards opaque cursors and opens and revokes retrieved UUIDs on the scoped routes", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    const base = "/api/canvas/repositories/2001/prototypes/1/share_links"
    const cursor = "opaque:/next+=&"
    const older = {
      ...link,
      id: otherId,
      url: `https://replica.example/shared/${otherId}`,
      buildNumber: 1,
    }
    const first = { shareLinks: [link], hasMore: true, nextCursor: cursor }
    const second = { shareLinks: [older], hasMore: false, nextCursor: null }
    f.respond((route) => (route === base ? first : second))
    assert.deepEqual(await f.sharing("list", { target }), first)
    assert.deepEqual(await f.sharing("list", { target, cursor }), second)
    const pageRoute = new URL(f.calls.at(-1).route, f.hub.origin)
    assert.equal(pageRoute.pathname, base)
    assert.deepEqual([...pageRoute.searchParams], [["cursor", cursor]])

    f.respond()
    assert.deepEqual(await f.sharing("open", { target, id: shareId }), { opened: true })
    assert.deepEqual(f.opened, [link.url])
    assert.deepEqual(await f.sharing("delete", { target, id: otherId }), {
      status: "revoked",
    })
    assert.equal(f.calls.at(-1).method, "DELETE")
    assert.equal(f.calls.at(-1).route, `${base}/${otherId}`)
    await assert.rejects(f.sharing("delete", { target, id: otherId }), {
      statusCode: 404,
    })
  })

  it("rejects reader settings, opens available links, and revokes only permitted links", async () => {
    const f = fixture()
    f.changePrototype({ viewerLogin: "octocat", publicShareOrigin: readerOrigin })
    const { target } = await f.sharing("context")
    const hosted = { ...link, url: `${readerOrigin}/s/${shareId}`, hasPassword: true }
    const unavailable = { ...link, id: otherId, url: null, viewerCanRevoke: false }
    const pendingId = "12345678-1234-4234-8234-123456789fed"
    const pending = {
      ...link,
      id: pendingId,
      url: `${readerOrigin}/s/${pendingId}`,
      status: "pending",
    }
    const page = {
      shareLinks: [hosted, unavailable, pending],
      hasMore: false,
      nextCursor: null,
    }
    f.respond(() => page)
    assert.deepEqual(await f.sharing("list", { target }), page)

    f.respond()
    await assert.rejects(
      f.sharing("open", { target, id: hosted.id, controlsQuery: "rc.page.title=%22Configured%22" }),
    )
    assert.deepEqual(f.opened, [])
    await f.sharing("open", { target, id: hosted.id })
    await assert.rejects(f.sharing("open", { target, id: unavailable.id }))
    await assert.rejects(f.sharing("open", { target, id: pending.id }))
    await assert.rejects(f.sharing("delete", { target, id: unavailable.id }))

    for (const id of [hosted.id, pending.id]) {
      f.respond(() => ({ status: "revoking" }))
      assert.deepEqual(await f.sharing("delete", { target, id }), { status: "revoking" })
      f.respond()
      await assert.rejects(f.sharing("open", { target, id }))
      await assert.rejects(f.sharing("delete", { target, id }))
    }
    assert.deepEqual(f.opened, [hosted.url])
    assert.deepEqual(
      f.calls
        .filter(({ method }) => method === "DELETE")
        .map(({ route }) => route.split("/").at(-1)),
      [hosted.id, pending.id],
    )
  })

  it("does not infer share permission from write access or a latest author", async () => {
    const f = fixture()
    f.changePrototype({ canManageShareLinks: false, canEdit: true })
    const context = await f.sharing("context")
    await assert.rejects(f.sharing("list", { target: context.target }), {
      statusCode: 403,
    })
    await assert.rejects(f.sharing("create", { target: context.target }), {
      statusCode: 403,
    })
    assert.equal(f.calls.length, 1)
    f.changePrototype({ canManageShareLinks: undefined })
    const olderContext = await f.sharing("context")
    assert.equal(olderContext.prototype.id, context.prototype.id)
    await assert.rejects(f.sharing("list", { target: olderContext.target }), {
      statusCode: 403,
    })
    for (const permission of [null, "true", 1]) {
      f.changePrototype({ canManageShareLinks: permission })
      await assert.rejects(f.sharing("context"), /Update Hub/)
    }
  })

  it("validates expiry, UTF-8 byte length, Build selection, ids, and page responses", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    for (const input of [
      { buildNumber: 3, label: "Review", expiration: "never" },
      { buildNumber: 2, label: "Review", expiration: "forever" },
      { buildNumber: 2, label: " ", expiration: "never" },
      { buildNumber: 2, label: "é".repeat(51), expiration: "never" },
    ])
      await assert.rejects(f.sharing("create", { target, ...input }), {
        statusCode: 422,
      })
    for (const id of [1, "../1"])
      await assert.rejects(f.sharing("delete", { target, id }), { statusCode: 404 })
    f.respond(() => ({ shareLinks: [{ ...link, id: 1 }], hasMore: false, nextCursor: null }))
    await assert.rejects(f.sharing("list", { target }), { statusCode: 502 })
    f.respond(() => ({ shareLinks: [], hasMore: true, nextCursor: null }))
    await assert.rejects(f.sharing("list", { target }), /invalid share-link list/)
  })

  it("rejects mismatched, unsafe or legacy public share URLs", async () => {
    const f = fixture()
    f.changePrototype({ publicShareOrigin: readerOrigin })
    const { target } = await f.sharing("context")
    for (const url of [
      `https://elsewhere.example/shared/${shareId}`,
      `https://replica.example/s/${shareId}`,
      `http://reader.example/s/${shareId}`,
      `https://another-reader.example/s/${shareId}`,
      `${readerOrigin}:8443/s/${shareId}`,
      `https://replica.example/shared/${otherId}`,
      `${readerOrigin}/s/${otherId}`,
      `https://replica.example/share/${shareId}`,
      `https://user:example@replica.example/shared/${shareId}`,
    ]) {
      f.respond(() => ({
        shareLinks: [{ ...link, url }],
        hasMore: false,
        nextCursor: null,
      }))
      await assert.rejects(f.sharing("list", { target }), { statusCode: 502 }, url)
    }
    assert.deepEqual(f.opened, [])
  })

  it("rejects malformed or non-isolated reader origins from Hub", async () => {
    const f = fixture()
    for (const publicShareOrigin of [
      "http://reader.example",
      `${f.hub.origin}:8443`,
      "https://user:example@reader.example",
      `${readerOrigin}/`,
      `${readerOrigin}/reader`,
      `${readerOrigin}?source=hub`,
      `${readerOrigin}#reader`,
    ]) {
      f.changePrototype({ publicShareOrigin })
      await assert.rejects(f.sharing("context"), { statusCode: 502 }, publicShareOrigin)
    }
  })

  for (const mode of ["missing", "null"]) {
    it(`lists Hub and addressless links but rejects reader URLs with a ${mode} pin`, async () => {
      const f = fixture()
      if (mode === "null") f.changePrototype({ publicShareOrigin: null })
      const { target } = await f.sharing("context")
      const addressless = { ...link, id: otherId, url: null }
      const page = { shareLinks: [link, addressless], hasMore: false, nextCursor: null }
      f.respond(() => page)
      assert.deepEqual(await f.sharing("list", { target }), page)

      f.respond(() => ({
        ...page,
        shareLinks: [{ ...addressless, url: `${readerOrigin}/s/${otherId}` }],
      }))
      await assert.rejects(f.sharing("list", { target }), { statusCode: 502 })
    })
  }

  it("reconciles from page one when an empty later page advertises a reader", async () => {
    const f = fixture()
    f.changePrototype({ publicShareOrigin: null })
    const { target } = await f.sharing("context")
    const first = { shareLinks: [link], hasMore: true, nextCursor: "next-page" }
    f.respond(() => ({ ...first, publicShareOrigin: null }))
    assert.deepEqual(await f.sharing("list", { target }), first)

    f.respond(() => ({
      shareLinks: [],
      hasMore: false,
      nextCursor: null,
      publicShareOrigin: readerOrigin,
    }))
    await assert.rejects(f.sharing("list", { target, cursor: first.nextCursor }), {
      code: "share_reader_origin_changed",
      statusCode: 409,
    })

    const refreshed = {
      shareLinks: [{ ...link, id: otherId, url: `${readerOrigin}/s/${otherId}` }],
      hasMore: false,
      nextCursor: null,
    }
    f.respond(() => ({ ...refreshed, publicShareOrigin: readerOrigin }))
    assert.deepEqual(await f.sharing("list", { target }), refreshed)
  })

  it("rejects stale checkout and switched Hub targets before creating", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    f.changeCheckout({
      repository: "github/prototype",
      branch: "prototype/other",
    })
    await assert.rejects(
      f.sharing("create", {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "never",
      }),
      { code: "stale_share_target" },
    )
    assert.equal(f.calls.length, 1)
    const switched = fixture()
    const context = await switched.sharing("context")
    switched.hub.origin = "https://other-hub.example"
    await assert.rejects(
      switched.sharing("create", {
        target: context.target,
        buildNumber: 2,
        label: "Review",
        expiration: "never",
      }),
      { code: "stale_share_target" },
    )
    assert.equal(switched.calls.length, 1)
  })

  it("guards double dispatch and reconciles unknown outcomes without replaying creation", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    let reject
    f.respond(
      () =>
        new Promise((_, failure) => {
          reject = failure
        }),
    )
    const input = {
      target,
      buildNumber: 2,
      label: "Review",
      expiration: "seven_days",
    }
    const pending = f.sharing("create", input)
    await new Promise((resolve) => setImmediate(resolve))
    await assert.rejects(f.sharing("create", input), /already in progress/)
    reject(
      Object.assign(new Error("Timed out"), {
        deliveryPhase: "after_dispatch",
      }),
    )
    await assert.rejects(pending, { code: "share_delivery_unknown" })
    await assert.rejects(f.sharing("create", input), {
      code: "share_delivery_unknown",
    })
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
    f.respond(() => ({
      shareLinks: [link],
      hasMore: false,
      nextCursor: null,
    }))
    await f.sharing("list", { target })
    assert.equal(f.calls.filter((call) => call.method === "POST").length, 1)
  })

  it("treats a malformed successful creation response as an unknown outcome", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    f.respond(() => ({ ...link, buildNumber: 3 }))
    await assert.rejects(
      f.sharing("create", {
        target,
        buildNumber: 2,
        label: "Review",
        expiration: "never",
      }),
      { code: "share_delivery_unknown" },
    )
  })

  it("accepts a reader address returned by creation only on the pinned origin", async () => {
    const f = fixture()
    f.changePrototype({ publicShareOrigin: readerOrigin })
    const { target } = await f.sharing("context")
    const input = { target, buildNumber: 2, label: "Review", expiration: "seven_days" }
    const hosted = { ...link, url: `${readerOrigin}/s/${shareId}` }
    f.respond(() => hosted)
    assert.deepEqual(await f.sharing("create", input), hosted)

    f.respond(() => ({
      ...hosted,
      id: otherId,
      url: `https://another-reader.example/s/${otherId}`,
    }))
    await assert.rejects(f.sharing("create", input), { code: "share_delivery_unknown" })
  })

  it("keeps passwords out of link data and checks the live requirement before Open", async () => {
    const f = fixture()
    f.changePrototype({
      publicShareOrigin: readerOrigin,
      shareLinkPasswordRequirement: "optional",
    })
    const { target, prototype } = await f.sharing("context")
    assert.equal(prototype.shareLinkPasswordRequirement, "optional")

    const passwordless = { ...link, url: `${readerOrigin}/s/${shareId}` }
    const protectedLink = {
      ...link,
      id: otherId,
      url: `${readerOrigin}/s/${otherId}`,
      label: "Protected review",
      hasPassword: true,
    }
    const password = "fixture-only-share-password"
    const input = {
      target,
      buildNumber: 2,
      label: protectedLink.label,
      expiration: "seven_days",
      password,
    }
    f.respond(() => ({ ...protectedLink, publicShareOrigin: readerOrigin, password }))
    assert.deepEqual(await f.sharing("create", input), protectedLink)
    const request = f.calls.at(-1)
    assert.equal(request.route, "/api/canvas/repositories/2001/prototypes/1/share_links")
    assert.deepEqual(request.body, {
      share_link: { build_number: 2, label: input.label, expiration: input.expiration, password },
    })

    const page = {
      shareLinks: [passwordless, protectedLink],
      hasMore: false,
      nextCursor: null,
      shareLinkPasswordRequirement: "optional",
    }
    f.respond(() => ({
      ...page,
      publicShareOrigin: readerOrigin,
      shareLinks: [passwordless, { ...protectedLink, password }],
    }))
    assert.deepEqual(await f.sharing("list", { target }), page)

    f.respond()
    const cached = { target, id: passwordless.id }
    await f.sharing("open", cached)
    f.changePrototype({ shareLinkPasswordRequirement: "required" })
    await assert.rejects(f.sharing("open", cached), {
      code: "share_link_password_required",
      statusCode: 409,
    })
    f.respond(() => ({
      ...page,
      publicShareOrigin: readerOrigin,
      shareLinkPasswordRequirement: "required",
    }))
    await f.sharing("list", { target })
    f.respond()
    await f.sharing("open", { target, id: protectedLink.id })
    assert.deepEqual(f.opened, [passwordless.url, protectedLink.url])
    assert.deepEqual(await f.sharing("delete", cached), { status: "revoked" })
    assert.equal(f.calls.at(-1).method, "DELETE")
  })

  it("reconciles an origin change during creation without replaying the write or changing the Build", async () => {
    const f = fixture()
    f.changePrototype({ publicShareOrigin: readerOrigin })
    const { target } = await f.sharing("context")
    const nextOrigin = "https://new-reader.example"
    const created = { ...link, url: `${nextOrigin}/s/${shareId}` }
    const input = { target, buildNumber: 2, label: created.label, expiration: "seven_days" }
    function writes() {
      return f.calls.filter(({ method }) => method === "POST" || method === "DELETE")
    }

    f.respond(() => ({ ...created, publicShareOrigin: nextOrigin }))
    await assert.rejects(f.sharing("create", input), {
      code: "share_reader_origin_changed",
      statusCode: 409,
    })
    await assert.rejects(f.sharing("create", input), { statusCode: 409 })

    const first = { shareLinks: [created], hasMore: true, nextCursor: "next-page" }
    f.respond(() => ({ ...first, publicShareOrigin: nextOrigin }))
    assert.deepEqual(await f.sharing("list", { target }), first)
    await assert.rejects(f.sharing("delete", { target, id: created.id }), { statusCode: 409 })

    const last = { shareLinks: [], hasMore: false, nextCursor: null }
    f.respond(() => ({ ...last, publicShareOrigin: nextOrigin }))
    assert.deepEqual(await f.sharing("list", { target, cursor: first.nextCursor }), last)

    f.changePrototype({ publicShareOrigin: nextOrigin, build: { number: 3 } })
    f.respond()
    await f.sharing("open", { target, id: created.id })
    assert.deepEqual(f.opened, [created.url])
    assert.equal(writes().length, 1)

    const followUp = {
      ...created,
      id: otherId,
      url: `${nextOrigin}/s/${otherId}`,
      label: "Follow-up",
    }
    f.respond(() => ({ ...followUp, publicShareOrigin: nextOrigin }))
    assert.deepEqual(await f.sharing("create", { ...input, label: followUp.label }), followUp)
    assert.deepEqual(
      writes().map(({ body }) => body?.share_link?.build_number),
      [2, 2],
    )
  })

  it("does not claim revocation when Hub omits the outcome", async () => {
    const f = fixture()
    const { target } = await f.sharing("context")
    await f.sharing("list", { target })
    f.respond(() => ({ deleted: true }))
    await assert.rejects(f.sharing("delete", { target, id: shareId }), {
      code: "share_delivery_unknown",
    })
  })
})
