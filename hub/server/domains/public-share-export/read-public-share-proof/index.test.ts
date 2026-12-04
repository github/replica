import { describe, expect, it } from "vitest"

import { createPublicShareProof } from "../create-public-share-proof"
import { hashPublicSharePassword } from "../hash-public-share-password"
import { maximumPublicShareCookieLifetime } from "../types"
import { readPublicShareProof } from "."

const manifest = {
  shareId: "8f14e45f-ceea-4e67-a1b2-c3d4e5f60718",
  mount: "/previews/github/1/2/",
}
const issuedAt = Date.parse("2026-11-29T08:00:00.000Z")

describe("readPublicShareProof()", () => {
  it("accepts a password proof only until the cookie lifetime has passed", async () => {
    const policy = { password: await hashPublicSharePassword("correct horse battery") }
    const proof = createPublicShareProof(manifest, policy, issuedAt)
    const lastValid = issuedAt + maximumPublicShareCookieLifetime - 1

    expect(readPublicShareProof(proof, manifest, policy, lastValid)).toEqual({ issuedAt })
    expect(
      readPublicShareProof(proof, manifest, policy, issuedAt + maximumPublicShareCookieLifetime),
    ).toBeNull()
  })

  it("refuses a proof issued in the future, for another password, or with an edited time", async () => {
    const policy = { password: await hashPublicSharePassword("correct horse battery") }
    const proof = createPublicShareProof(manifest, policy, issuedAt)
    const changed = { password: await hashPublicSharePassword("battery staple horse") }
    const signature = proof.slice(proof.indexOf("."))

    expect(readPublicShareProof(proof, manifest, policy, issuedAt - 120_000)).toBeNull()
    expect(readPublicShareProof(proof, manifest, changed, issuedAt)).toBeNull()
    expect(
      readPublicShareProof(`${issuedAt / 1000 + 60}${signature}`, manifest, policy, issuedAt),
    ).toBeNull()
    expect(readPublicShareProof("open", manifest, policy, issuedAt)).toBeNull()
  })

  it("accepts the open proof for a share without a password only while its policy allows that", () => {
    expect(readPublicShareProof("open", manifest, { password: null }, issuedAt)).toBeNull()
    expect(
      readPublicShareProof("open", manifest, { password: null, passwordOptional: true }, issuedAt),
    ).toEqual({ issuedAt })
  })
})
