import { randomBytes, randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { privatePreviewAddress } from "../../../utils/private-preview-address"
import { maximumResumeTokenLength } from "../types"
import { createLaunchProof } from "."

const address = privatePreviewAddress("901", "1201")!
const otherAddress = privatePreviewAddress("901", "1202")!
const settings = {
  hubOrigin: "https://hub.example.com",
  readerOrigin: "https://preview.example.net",
  readerSecret: randomBytes(32).toString("base64url"),
}
const challenge = "a".repeat(64)
const browser = randomBytes(32).toString("base64url")

describe("createLaunchProof()", () => {
  it("rejects a token signed for another purpose, address, or reader secret", () => {
    const proof = createLaunchProof(settings)
    const buildId = randomUUID()
    const intent = proof.start(address, buildId, "b".repeat(64), new Date(Date.now() + 30_000))
    const continuation = proof.attest(intent, address, () => challenge)!
    const resume = proof.startResume(address, buildId, challenge, "/")!.token
    const marker = proof.identifyBuild(address, buildId, Date.now() + 60_000, browser)

    expect(proof.read(continuation, address)).toMatchObject({ buildId, challenge })
    expect(proof.read(intent, address)).toBeNull()
    expect(proof.read(resume, address)).toBeNull()
    expect(proof.readResume(continuation, address)).toBeNull()
    expect(proof.readResume(marker, address)).toBeNull()
    expect(proof.readBuild(resume, address, browser)).toBeNull()
    expect(proof.attest(continuation, address, () => challenge)).toBeNull()

    expect(proof.read(continuation, otherAddress)).toBeNull()
    expect(proof.readResume(resume, otherAddress)).toBeNull()
    expect(proof.readBuild(marker, otherAddress, browser)).toBeNull()

    const otherSecret = createLaunchProof({
      ...settings,
      readerSecret: randomBytes(32).toString("base64url"),
    })
    expect(otherSecret.read(continuation, address)).toBeNull()
    expect(otherSecret.readResume(resume, address)).toBeNull()
    expect(otherSecret.readBuild(marker, address, browser)).toBeNull()
  })

  it("reads a Build marker only before its deadline", () => {
    const proof = createLaunchProof(settings)
    const buildId = randomUUID()
    const deadline = Date.now() + 60_000
    const marker = proof.identifyBuild(address, buildId, deadline, browser)

    expect(proof.readBuild(marker, address, browser)).toEqual({ buildId, deadline })
    expect(proof.readBuild(marker, address, randomBytes(32).toString("base64url"))).toBeNull()
    vi.spyOn(Date, "now").mockReturnValue(deadline)
    expect(proof.readBuild(marker, address, browser)).toBeNull()
  })

  it.each([
    { reason: "traversal", page: "/../admin" },
    { reason: "a reserved reader route", page: "/__replica/exchange/901/1201" },
    { reason: "an absolute URL", page: "https://example.com/" },
    { reason: "an unnormalized path", page: "checkout" },
    { reason: "traversal before a query", page: "/../admin?step=2" },
    { reason: "a fragment", page: "/checkout#total" },
    { reason: "a control character in its query", page: "/checkout?note=a\nb" },
    { reason: "a query over 2,048 bytes", page: `/checkout?${"q".repeat(2048)}` },
  ])("does not sign a renewal destination with $reason", ({ page }) => {
    expect(
      createLaunchProof(settings).startResume(address, randomUUID(), challenge, page),
    ).toBeNull()
  })

  it("signs a long renewal query that a start page would refuse", () => {
    const proof = createLaunchProof(settings)
    const page = `/${"p".repeat(2047)}?q=C%3A%5CUsers\\&note=%0A&${"q".repeat(2000)}`
    const token = proof.startResume(address, randomUUID(), challenge, page)!.token

    expect(proof.readResume(token, address)?.page).toBe(page)
  })

  it("does not read a renewal state beyond the size limit", () => {
    const proof = createLaunchProof(settings)
    const token = proof.startResume(address, randomUUID(), challenge, "/")!.token
    const [value, signature] = token.split(".")
    const padded = `${value}${"A".repeat(maximumResumeTokenLength)}.${signature}`

    expect(proof.readResume(token, address)).not.toBeNull()
    expect(proof.readResume(padded, address)).toBeNull()
  })

  it("reads a reuse state only for the Hub session, address and lifetime it was signed for", () => {
    const proof = createLaunchProof(settings)
    const buildId = randomUUID()
    const session = "b".repeat(64)
    const signedAt = Date.now()
    vi.spyOn(Date, "now").mockReturnValue(signedAt)
    const state = proof.startReuse(address, buildId, session, "/checkout?step=2")!
    const [value, signature] = state.split(".")

    expect(proof.readReuse(state, address, session)).toEqual({ buildId, page: "/checkout?step=2" })
    // A reader session from another Hub session, such as after switching accounts, is refused.
    expect(proof.readReuse(state, address, "c".repeat(64))).toBeNull()
    expect(proof.readReuse(state, otherAddress, session)).toBeNull()
    expect(proof.readReuse(`${value}A.${signature}`, address, session)).toBeNull()
    expect(
      createLaunchProof({
        ...settings,
        readerSecret: randomBytes(32).toString("base64url"),
      }).readReuse(state, address, session),
    ).toBeNull()
    const intent = proof.start(address, buildId, session, new Date(signedAt + 30_000))
    expect(proof.readReuse(intent, address, session)).toBeNull()
    expect(
      proof.readReuse(proof.startResume(address, buildId, challenge, "/")!.token, address, session),
    ).toBeNull()
    expect(proof.readResume(state, address)).toBeNull()

    vi.spyOn(Date, "now").mockReturnValue(signedAt + 29_999)
    expect(proof.readReuse(state, address, session)).not.toBeNull()
    vi.spyOn(Date, "now").mockReturnValue(signedAt + 30_000)
    expect(proof.readReuse(state, address, session)).toBeNull()
  })

  it.each([
    { reason: "traversal", page: "/../admin" },
    { reason: "the reader's own reuse route", page: "/.replica-internal/reuse" },
    { reason: "an absolute URL", page: "https://example.com/" },
    { reason: "an unnormalized path", page: "checkout" },
  ])("does not sign a reuse destination with $reason", ({ page }) => {
    expect(
      createLaunchProof(settings).startReuse(address, randomUUID(), "b".repeat(64), page),
    ).toBeNull()
  })
})
