import { createHash, randomBytes, randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { privatePreviewAddress } from "../../../utils/private-preview-address"
import { createPrivatePreviewAuthority } from "."

type Dependencies = Parameters<typeof createPrivatePreviewAuthority>[0]
type Viewer = Awaited<ReturnType<Dependencies["restoreSession"]>> & object

const address = privatePreviewAddress("901", "1201")!
const path = "dist/style.css"
const file = { storageKey: "synthetic-style", byteLength: 20 }
const allowedFile = { ...file, path }
const readerOrigin = "https://reader.example.test"

function readerSession(sessionDigest: string, buildId: string) {
  return {
    buildId,
    sessionDigest,
    readerOrigin,
    tokenDigest: randomBytes(32).toString("hex"),
    challengeDigest: null,
    now: new Date(),
    // Outlasts the fake performance clock advanced past the remembered-result lifetime.
    expiresAt: new Date(Date.now() + 60 * 60_000),
  }
}

function fixture() {
  const viewer: Viewer = {
    userId: randomUUID(),
    membershipId: randomUUID(),
    role: "MEMBER",
    sessionProvider: "github",
  }
  const target = { buildId: randomUUID(), repositoryId: randomUUID(), startPage: "/" }
  const sessionDigest = randomBytes(32).toString("hex")
  const restoreSession = vi.fn<Dependencies["restoreSession"]>().mockResolvedValue(viewer)
  const isRepositoryVisible = vi.fn<Dependencies["isRepositoryVisible"]>().mockResolvedValue(true)
  const hasCurrentRepositoryAccess = vi
    .fn<Dependencies["hasCurrentRepositoryAccess"]>()
    .mockResolvedValue(true)
  const findTarget = vi.fn<Dependencies["findTarget"]>().mockResolvedValue(target)
  const read = vi
    .fn<Dependencies["access"]["read"]>()
    .mockImplementation(() => Promise.resolve(readerSession(sessionDigest, target.buildId)))
  const exchange = vi.fn<Dependencies["access"]["exchange"]>().mockResolvedValue(true)
  const findDistFile = vi.fn<Dependencies["findDistFile"]>().mockResolvedValue(file)
  const authority = createPrivatePreviewAuthority({
    readerOrigin,
    restoreSession,
    isRepositoryVisible,
    hasCurrentRepositoryAccess,
    findTarget,
    access: {
      clock: vi.fn(() => Promise.resolve(new Date())),
      read,
      issue: vi.fn<Dependencies["access"]["issue"]>(),
      exchange,
    },
    findDistFile,
    storage: { read: vi.fn<Dependencies["storage"]["read"]>() },
  })
  return {
    viewer,
    target,
    sessionDigest,
    restoreSession,
    isRepositoryVisible,
    hasCurrentRepositoryAccess,
    findTarget,
    read,
    findDistFile,
    authority,
    requestFile: (requested = address, token = randomBytes(32).toString("base64url")) =>
      authority.authorizeFile(token, requested, path, false),
  }
}

function deferred<Value = boolean>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Value>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

describe("createPrivatePreviewAuthority()", () => {
  describe("authorizeFile()", () => {
    it("shares one in-flight repository check between concurrent file requests", async () => {
      const { viewer, target, isRepositoryVisible, hasCurrentRepositoryAccess, requestFile } =
        fixture()
      const check = deferred()
      hasCurrentRepositoryAccess.mockReturnValue(check.promise)

      const requests = [requestFile(), requestFile(), requestFile()]
      await vi.waitFor(() => expect(isRepositoryVisible).toHaveBeenCalledTimes(3))
      await new Promise((settle) => setImmediate(settle))

      expect(hasCurrentRepositoryAccess).toHaveBeenCalledExactlyOnceWith(
        viewer,
        target.repositoryId,
        BigInt(address.repositoryId),
      )
      check.resolve(true)
      await expect(Promise.all(requests)).resolves.toEqual([allowedFile, allowedFile, allowedFile])
    })

    it("shares the access check and batches later checks for concurrent requests with one access token", async () => {
      const { viewer, restoreSession, hasCurrentRepositoryAccess, read, requestFile } = fixture()
      const token = randomBytes(32).toString("base64url")
      const recheck = deferred<Viewer>()
      restoreSession.mockResolvedValueOnce(viewer).mockReturnValueOnce(recheck.promise)

      const requests = Array.from({ length: 4 }, () => requestFile(address, token))
      await vi.waitFor(() => expect(restoreSession).toHaveBeenCalledTimes(2))
      await new Promise((settle) => setImmediate(settle))
      recheck.resolve(viewer)

      await expect(Promise.all(requests)).resolves.toEqual(requests.map(() => allowedFile))
      expect(read).toHaveBeenCalledOnce()
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()
      // One check before the lookups, the running recheck and one recheck shared by the rest.
      expect(restoreSession).toHaveBeenCalledTimes(3)
    })

    it("withholds a file whose lookup finished while an earlier recheck was running when the Hub session ends", async () => {
      const { viewer, restoreSession, findDistFile, requestFile } = fixture()
      const token = randomBytes(32).toString("base64url")
      const recheck = deferred<Viewer>()
      const lookup = deferred<typeof file>()
      restoreSession
        .mockResolvedValueOnce(viewer)
        .mockReturnValueOnce(recheck.promise)
        .mockResolvedValueOnce(null)
      findDistFile.mockResolvedValueOnce(file).mockReturnValueOnce(lookup.promise)

      const requests = [requestFile(address, token), requestFile(address, token)]
      await vi.waitFor(() => expect(restoreSession).toHaveBeenCalledTimes(2))
      lookup.resolve(file)
      await new Promise((settle) => setImmediate(settle))
      recheck.resolve(viewer)

      await expect(Promise.all(requests)).resolves.toEqual([allowedFile, "session-ended"])
    })

    it("starts the next recheck for waiting requests after the running recheck fails", async () => {
      const { viewer, restoreSession, requestFile } = fixture()
      const token = randomBytes(32).toString("base64url")
      const recheck = deferred<Viewer>()
      const unavailable = new Error("Synthetic database outage")
      restoreSession.mockResolvedValueOnce(viewer).mockReturnValueOnce(recheck.promise)

      const requests = Array.from({ length: 3 }, () => requestFile(address, token))
      await vi.waitFor(() => expect(restoreSession).toHaveBeenCalledTimes(2))
      await new Promise((settle) => setImmediate(settle))
      recheck.reject(unavailable)

      await expect(Promise.allSettled(requests)).resolves.toEqual([
        { status: "rejected", reason: unavailable },
        { status: "fulfilled", value: allowedFile },
        { status: "fulfilled", value: allowedFile },
      ])
      await expect(requestFile(address, token)).resolves.toEqual(allowedFile)
    })

    it("checks again for an access token after its shared check fails", async () => {
      const { restoreSession, read, requestFile } = fixture()
      const token = randomBytes(32).toString("base64url")
      const unavailable = new Error("Synthetic database outage")
      restoreSession.mockRejectedValueOnce(unavailable)

      const requests = Array.from({ length: 3 }, () => requestFile(address, token))

      await expect(Promise.allSettled(requests)).resolves.toEqual(
        requests.map(() => ({ status: "rejected", reason: unavailable })),
      )
      await expect(requestFile(address, token)).resolves.toEqual(allowedFile)
      expect(read).toHaveBeenCalledTimes(2)
    })

    it("ends every request sharing an access token whose reader session expires while its file is looked up", async () => {
      vi.useFakeTimers({ toFake: ["performance"] })
      const { target, sessionDigest, read, findDistFile, requestFile } = fixture()
      const token = randomBytes(32).toString("base64url")
      const now = new Date()
      read.mockResolvedValue({
        ...readerSession(sessionDigest, target.buildId),
        now,
        expiresAt: new Date(now.getTime() + 60_000),
      })
      const lookup = deferred<typeof file>()
      findDistFile.mockReturnValue(lookup.promise)

      const requests = Array.from({ length: 3 }, () => requestFile(address, token))
      await vi.waitFor(() => expect(findDistFile).toHaveBeenCalledTimes(3))
      vi.advanceTimersByTime(60_000)
      lookup.resolve(file)

      await expect(Promise.all(requests)).resolves.toEqual(requests.map(() => "session-ended"))
    })

    it("reuses the repository check passed by an exchange for that Hub session's file requests", async () => {
      const { target, hasCurrentRepositoryAccess, read, authority, requestFile } = fixture()

      const exchanged = await authority.exchange("synthetic-grant", address, "synthetic-challenge")
      expect(exchanged).toMatchObject({ buildId: target.buildId })
      await expect(requestFile(address, exchanged!.access)).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()

      read.mockResolvedValueOnce(readerSession(randomBytes(32).toString("hex"), target.buildId))
      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
    })

    it("does not reuse an exchange's repository check when a file request sees GitHub deny access while it runs", async () => {
      const { hasCurrentRepositoryAccess, authority, requestFile } = fixture()
      const check = deferred()
      hasCurrentRepositoryAccess.mockReturnValueOnce(check.promise).mockResolvedValueOnce(false)

      const exchanging = authority.exchange("synthetic-grant", address, "synthetic-challenge")
      await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce())
      await expect(requestFile()).resolves.toBeNull()
      check.resolve(true)
      await exchanging

      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(3)
    })

    it("reuses an exchange's repository check for five minutes from when the check started", async () => {
      vi.useFakeTimers({ toFake: ["performance"] })
      const { hasCurrentRepositoryAccess, authority, requestFile } = fixture()
      const check = deferred()
      let checkStarted = 0
      hasCurrentRepositoryAccess.mockImplementationOnce(() => {
        checkStarted = performance.now()
        return check.promise
      })

      const exchanging = authority.exchange("synthetic-grant", address, "synthetic-challenge")
      await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce())
      vi.advanceTimersByTime(2 * 60_000)
      check.resolve(true)
      const exchanged = await exchanging
      vi.advanceTimersByTime(checkStarted + 5 * 60_000 - 1 - performance.now())
      await expect(requestFile(address, exchanged!.access)).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()

      vi.advanceTimersByTime(1)
      await expect(requestFile(address, exchanged!.access)).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
    })

    it("reuses an allowed repository check for five minutes and then checks again", async () => {
      vi.useFakeTimers({ toFake: ["performance"] })
      const { hasCurrentRepositoryAccess, requestFile } = fixture()

      await expect(requestFile()).resolves.toEqual(allowedFile)
      vi.advanceTimersByTime(5 * 60_000 - 1)
      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()

      vi.advanceTimersByTime(1)
      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
    })

    it.each(["denies access", "is unavailable"] as const)(
      "checks again after the repository check %s",
      async (outcome) => {
        const { hasCurrentRepositoryAccess, requestFile } = fixture()
        const unavailable = new Error("Synthetic repository authority outage")
        if (outcome === "denies access") hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
        else hasCurrentRepositoryAccess.mockRejectedValueOnce(unavailable)

        const first = requestFile()

        if (outcome === "denies access") await expect(first).resolves.toBeNull()
        else await expect(first).rejects.toBe(unavailable)
        await expect(requestFile()).resolves.toEqual(allowedFile)
        expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
      },
    )

    it.each([
      "another Hub session of the same user",
      "a changed role in the same Hub session",
      "another Build",
    ] as const)("does not reuse an allowed repository check for %s", async (change) => {
      const {
        viewer,
        target,
        sessionDigest,
        restoreSession,
        hasCurrentRepositoryAccess,
        findTarget,
        read,
        requestFile,
      } = fixture()
      await expect(requestFile()).resolves.toEqual(allowedFile)

      let requested = address
      if (change === "another Hub session of the same user") {
        read.mockResolvedValue(readerSession(randomBytes(32).toString("hex"), target.buildId))
      } else if (change === "a changed role in the same Hub session") {
        restoreSession.mockResolvedValue({ ...viewer, role: "ADMINISTRATOR" })
      } else {
        const otherTarget = { ...target, buildId: randomUUID() }
        requested = privatePreviewAddress("901", "1202")!
        findTarget.mockImplementation((candidate) =>
          Promise.resolve(candidate.runId === requested.runId ? otherTarget : target),
        )
        read.mockResolvedValue(readerSession(sessionDigest, otherTarget.buildId))
      }

      await expect(requestFile(requested)).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
    })

    it.each([
      ["the Hub session ends", "session-ended"],
      ["the repository is no longer visible", null],
      ["the run's Build is no longer the reader session's Build", null],
    ] as const)(
      "forgets an allowed repository check when %s",
      async (revocation, revokedResult) => {
        const {
          viewer,
          target,
          restoreSession,
          isRepositoryVisible,
          hasCurrentRepositoryAccess,
          findTarget,
          requestFile,
        } = fixture()
        await expect(requestFile()).resolves.toEqual(allowedFile)

        if (revocation === "the Hub session ends") restoreSession.mockResolvedValueOnce(null)
        else if (revocation === "the repository is no longer visible")
          isRepositoryVisible.mockResolvedValueOnce(false)
        else findTarget.mockResolvedValueOnce({ ...target, buildId: randomUUID() })
        await expect(requestFile()).resolves.toBe(revokedResult)
        restoreSession.mockResolvedValue(viewer)
        isRepositoryVisible.mockResolvedValue(true)

        await expect(requestFile()).resolves.toEqual(allowedFile)
        expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
      },
    )

    it("keeps an allowed repository check when a Build in another repository fails its local check", async () => {
      const { target, hasCurrentRepositoryAccess, findTarget, requestFile } = fixture()
      const otherRepository = privatePreviewAddress("902", "1201")!
      findTarget.mockImplementation((candidate) =>
        Promise.resolve(candidate.repositoryId === address.repositoryId ? target : null),
      )
      await expect(requestFile()).resolves.toEqual(allowedFile)

      await expect(requestFile(otherRepository)).resolves.toBeNull()

      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()
    })

    it("forgets allowed checks for other Builds in a repository when GitHub denies one of its Builds", async () => {
      const { target, sessionDigest, hasCurrentRepositoryAccess, findTarget, read, requestFile } =
        fixture()
      const otherBuild = { ...target, buildId: randomUUID() }
      const otherAddress = privatePreviewAddress(address.repositoryId, "1202")!
      findTarget.mockImplementation((candidate) =>
        Promise.resolve(candidate.runId === otherAddress.runId ? otherBuild : target),
      )
      function requestOtherBuild() {
        read.mockResolvedValueOnce(readerSession(sessionDigest, otherBuild.buildId))
        return requestFile(otherAddress)
      }
      await expect(requestOtherBuild()).resolves.toEqual(allowedFile)

      hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
      await expect(requestFile()).resolves.toBeNull()

      await expect(requestOtherBuild()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(3)
    })

    it.each([
      ["the Hub session ends", "session-ended"],
      ["the repository is no longer visible", null],
    ] as const)(
      "withholds a file whose repository check was in flight when %s",
      async (revocation, revokedResult) => {
        const { restoreSession, isRepositoryVisible, hasCurrentRepositoryAccess, requestFile } =
          fixture()
        const check = deferred()
        hasCurrentRepositoryAccess.mockReturnValueOnce(check.promise)

        const waiting = requestFile()
        await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce())
        if (revocation === "the Hub session ends") restoreSession.mockResolvedValueOnce(null)
        else isRepositoryVisible.mockResolvedValueOnce(false)
        await expect(requestFile()).resolves.toBe(revokedResult)
        check.resolve(true)

        await expect(waiting).resolves.toBeNull()
        await expect(requestFile()).resolves.toEqual(allowedFile)
        expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
      },
    )

    it("withholds a file whose allowed check was in use when a launch sees GitHub deny access", async () => {
      const {
        target,
        sessionDigest,
        hasCurrentRepositoryAccess,
        findDistFile,
        authority,
        requestFile,
      } = fixture()
      const lookup = deferred<typeof file>()
      findDistFile.mockImplementation((_, requested) =>
        requested === path ? lookup.promise : Promise.resolve(null),
      )

      const waiting = requestFile()
      await vi.waitFor(() => expect(findDistFile).toHaveBeenCalledWith(target.buildId, path))
      hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
      await expect(authority.launch(sessionDigest, address, target.buildId)).resolves.toBe("denied")
      lookup.resolve(file)

      await expect(waiting).resolves.toBeNull()
    })

    it("withholds the files of requests sharing an allowed check whenever a launch sees GitHub deny access before they finish", async () => {
      const outcomes = []
      // Lands the denial at each point from the shared check passing to the requests' file lookups.
      for (let delay = 0; delay <= 12; delay += 1) {
        const {
          target,
          sessionDigest,
          hasCurrentRepositoryAccess,
          findDistFile,
          authority,
          requestFile,
        } = fixture()
        const token = randomBytes(32).toString("base64url")
        const shared = deferred()
        const launchCheck = deferred()
        const lookup = deferred<typeof file>()
        hasCurrentRepositoryAccess
          .mockReturnValueOnce(shared.promise)
          .mockReturnValueOnce(launchCheck.promise)
        findDistFile.mockImplementation((_, requested) =>
          requested === path ? lookup.promise : Promise.resolve(null),
        )

        const first = requestFile(address, token)
        await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce())
        const joined = requestFile(address, token)
        const launching = authority.launch(sessionDigest, address, target.buildId)
        await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2))
        shared.resolve(true)
        for (let tick = 0; tick < delay; tick += 1) await Promise.resolve()
        launchCheck.resolve(false)
        await expect(launching).resolves.toBe("denied")
        lookup.resolve(file)

        outcomes.push({ delay, files: await Promise.all([first, joined]) })
      }

      expect(outcomes).toEqual(outcomes.map(({ delay }) => ({ delay, files: [null, null] })))
    })

    it("checks GitHub again for an access token whose shared check is still waiting when a launch sees GitHub deny access", async () => {
      const {
        target,
        sessionDigest,
        hasCurrentRepositoryAccess,
        findDistFile,
        authority,
        requestFile,
      } = fixture()
      const token = randomBytes(32).toString("base64url")
      const check = deferred()
      hasCurrentRepositoryAccess
        .mockReturnValueOnce(check.promise)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
      findDistFile.mockImplementation((_, requested) =>
        Promise.resolve(requested === path ? file : null),
      )

      const waiting = requestFile(address, token)
      await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce())
      await expect(authority.launch(sessionDigest, address, target.buildId)).resolves.toBe("denied")
      const later = requestFile(address, token)
      check.resolve(true)

      await expect(Promise.all([waiting, later])).resolves.toEqual([null, null])
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(3)
    })

    it("withholds a file whose allowed check was in use when its renewal is denied", async () => {
      vi.useFakeTimers({ toFake: ["performance"] })
      const { target, hasCurrentRepositoryAccess, findDistFile, requestFile } = fixture()
      const lookup = deferred<typeof file>()
      findDistFile.mockReturnValueOnce(lookup.promise)

      const waiting = requestFile()
      await vi.waitFor(() => expect(findDistFile).toHaveBeenCalledWith(target.buildId, path))
      vi.advanceTimersByTime(5 * 60_000)
      hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
      await expect(requestFile()).resolves.toBeNull()
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
      lookup.resolve(file)

      await expect(waiting).resolves.toBeNull()
    })

    it("withholds a file whose allowed check was evicted for capacity when a launch sees GitHub deny access", async () => {
      const {
        target,
        sessionDigest,
        read,
        hasCurrentRepositoryAccess,
        findDistFile,
        authority,
        requestFile,
      } = fixture()
      const lookup = deferred<typeof file>()
      findDistFile.mockImplementation((_, requested) =>
        Promise.resolve(requested === path ? file : null),
      )
      findDistFile.mockReturnValueOnce(lookup.promise)

      const waiting = requestFile()
      await vi.waitFor(() => expect(findDistFile).toHaveBeenCalledWith(target.buildId, path))
      read.mockImplementation((tokenDigest) =>
        Promise.resolve(readerSession(tokenDigest, target.buildId)),
      )
      await Promise.all(Array.from({ length: 1024 }, () => requestFile()))
      hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
      await expect(authority.launch(sessionDigest, address, target.buildId)).resolves.toBe("denied")
      lookup.resolve(file)

      await expect(waiting).resolves.toBeNull()
    })

    it("withholds a file whose allowed check was in use when a launch sees GitHub deny access after a failed renewal", async () => {
      vi.useFakeTimers({ toFake: ["performance"] })
      const {
        target,
        sessionDigest,
        hasCurrentRepositoryAccess,
        findDistFile,
        authority,
        requestFile,
      } = fixture()
      const unavailable = new Error("Synthetic repository authority outage")
      const lookup = deferred<typeof file>()
      findDistFile.mockImplementation((_, requested) =>
        Promise.resolve(requested === path ? file : null),
      )
      findDistFile.mockReturnValueOnce(lookup.promise)

      const waiting = requestFile()
      await vi.waitFor(() => expect(findDistFile).toHaveBeenCalledWith(target.buildId, path))
      vi.advanceTimersByTime(5 * 60_000)
      hasCurrentRepositoryAccess.mockRejectedValueOnce(unavailable)
      await expect(requestFile()).rejects.toBe(unavailable)
      hasCurrentRepositoryAccess.mockResolvedValueOnce(false)
      await expect(authority.launch(sessionDigest, address, target.buildId)).resolves.toBe("denied")
      lookup.resolve(file)

      await expect(waiting).resolves.toBeNull()
    })

    it("checks GitHub again after a launch finds the repository no longer visible", async () => {
      const {
        target,
        sessionDigest,
        isRepositoryVisible,
        hasCurrentRepositoryAccess,
        authority,
        requestFile,
      } = fixture()
      await expect(requestFile()).resolves.toEqual(allowedFile)

      isRepositoryVisible.mockResolvedValueOnce(false)
      await expect(authority.launch(sessionDigest, address, target.buildId)).resolves.toBe("denied")
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledOnce()

      await expect(requestFile()).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(2)
    })

    it("makes room for another viewer by forgetting an old allowed check when 1,024 are remembered", async () => {
      const { target, read, hasCurrentRepositoryAccess, requestFile } = fixture()
      read.mockImplementation((tokenDigest) =>
        Promise.resolve(readerSession(tokenDigest, target.buildId)),
      )
      const tokens = Array.from({ length: 1024 }, () => randomBytes(32).toString("base64url"))
      await expect(
        Promise.all(tokens.map((token) => requestFile(address, token))),
      ).resolves.toEqual(tokens.map(() => allowedFile))

      await expect(requestFile()).resolves.toEqual(allowedFile)
      await expect(requestFile(address, tokens[1023])).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(1025)

      await expect(requestFile(address, tokens[0])).resolves.toEqual(allowedFile)
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(1026)
    })

    it("rejects another viewer without checking GitHub while 1,024 checks are in flight", async () => {
      const { target, read, hasCurrentRepositoryAccess, requestFile } = fixture()
      read.mockImplementation((tokenDigest) =>
        Promise.resolve(readerSession(tokenDigest, target.buildId)),
      )
      const check = deferred()
      hasCurrentRepositoryAccess.mockReturnValue(check.promise)
      const waiting = Array.from({ length: 1024 }, () => requestFile())
      await vi.waitFor(() => expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(1024))
      hasCurrentRepositoryAccess.mockResolvedValue(true)

      await expect(requestFile()).rejects.toThrow()
      expect(hasCurrentRepositoryAccess).toHaveBeenCalledTimes(1024)

      check.resolve(true)
      await expect(Promise.all(waiting)).resolves.toEqual(waiting.map(() => allowedFile))
    })
  })

  describe("locateInline()", () => {
    it("returns the Build's start page without checking GitHub or the Build's files", async () => {
      const {
        viewer,
        target,
        sessionDigest,
        isRepositoryVisible,
        hasCurrentRepositoryAccess,
        findDistFile,
        authority,
      } = fixture()
      target.startPage = "welcome?tab=1"

      await expect(authority.locateInline(sessionDigest, address, target.buildId)).resolves.toEqual(
        {
          startPage: "/welcome?tab=1",
        },
      )
      expect(isRepositoryVisible).toHaveBeenCalledExactlyOnceWith(viewer, target.repositoryId)
      expect(hasCurrentRepositoryAccess).not.toHaveBeenCalled()
      expect(findDistFile).not.toHaveBeenCalled()
    })

    it.each([
      "the Hub session ended",
      "another Build was requested",
      "the run has no Build",
      "the repository is not visible",
      "the start page leaves the mount",
    ] as const)("does not locate a Build when %s", async (reason) => {
      const { target, sessionDigest, restoreSession, isRepositoryVisible, findTarget, authority } =
        fixture()
      let buildId = target.buildId
      if (reason === "the Hub session ended") restoreSession.mockResolvedValue(null)
      else if (reason === "another Build was requested") buildId = randomUUID()
      else if (reason === "the run has no Build") findTarget.mockResolvedValue(null)
      else if (reason === "the repository is not visible")
        isRepositoryVisible.mockResolvedValue(false)
      else target.startPage = "/../admin"

      await expect(authority.locateInline(sessionDigest, address, buildId)).resolves.toBeNull()
    })
  })

  describe("readerSession()", () => {
    it("reads the Hub session and Build that a reader session belongs to", async () => {
      const { target, sessionDigest, read, authority } = fixture()
      const token = randomBytes(32).toString("base64url")

      await expect(authority.readerSession(token)).resolves.toEqual({
        sessionDigest,
        buildId: target.buildId,
      })
      expect(read).toHaveBeenCalledExactlyOnceWith(
        createHash("sha256").update(token).digest("hex"),
        readerOrigin,
        null,
      )

      read.mockResolvedValueOnce(null)
      await expect(authority.readerSession(token)).resolves.toBeNull()
    })
  })
})
