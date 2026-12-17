import { describe, expect, it } from "vitest"

import { listingDeniedCondition } from "../../private-preview/plan/index.ts"
import { verifyShareGrants, type ExpectedShareGrants } from "./index.ts"

const subscriptionId = "00000000-0000-0000-0000-000000000001"
const readerPrincipalId = "11111111-1111-4111-8111-111111111111"
const hubPrincipalId = "22222222-2222-4222-8222-222222222222"
const groupId = "33333333-3333-4333-8333-333333333333"
const accountId = `/subscriptions/${subscriptionId}/resourceGroups/sample-hub-share/providers/Microsoft.Storage/storageAccounts/samplehubpub`
const containerId = `${accountId}/blobServices/default/containers/public-share-exports`
const acrId = `/subscriptions/${subscriptionId}/resourceGroups/foundation/providers/Microsoft.ContainerRegistry/registries/sample`
const expected: ExpectedShareGrants = {
  subscriptionId,
  reader: "enabled",
  readerPrincipalId,
  hubPrincipalId,
  writer: true,
  acrId,
  containerId,
}

let next = 0
function grant(
  principalId: string,
  roleDefinitionName: string,
  scope: string,
  condition: string | null = null,
) {
  next += 1
  return {
    id: `${scope}/providers/Microsoft.Authorization/roleAssignments/${next}`,
    scope,
    principalId,
    roleDefinitionName,
    condition,
    conditionVersion: condition ? "2.0" : null,
  }
}
const acrPull = () => grant(readerPrincipalId, "AcrPull", acrId)
const readerExports = (
  principalId = readerPrincipalId,
  condition: string | null = listingDeniedCondition,
) => grant(principalId, "Storage Blob Data Reader", containerId, condition)
const hubWriter = () => grant(hubPrincipalId, "Storage Blob Data Contributor", containerId)

// Azure returns each identity's effective grants, including those made to its groups.
function azure(reader: ReturnType<typeof grant>[], hub: ReturnType<typeof grant>[]) {
  return async (...args: string[]) => {
    const assignee = args[args.indexOf("--assignee-object-id") + 1]
    if (assignee === readerPrincipalId) return reader
    if (assignee === hubPrincipalId) return hub
    throw new Error(`Unexpected role assignment query: ${args.join(" ")}`)
  }
}

describe("verifyShareGrants", () => {
  it("accepts the reader's image pull and listing-denied export grant with exactly one Hub writer grant", async () => {
    await expect(
      verifyShareGrants(azure([acrPull(), readerExports()], [hubWriter()]), expected),
    ).resolves.toEqual([])
  })

  it.each([
    ["AcrPull", () => [readerExports()]],
    ["Storage Blob Data Reader", () => [acrPull()]],
  ])("flags a reader missing %s after a change", async (role, reader) => {
    const problems = await verifyShareGrants(azure(reader(), [hubWriter()]), expected)

    expect(problems).toEqual([expect.stringContaining(`missing ${role}`)])
  })

  it("counts a Hub grant inherited from the subscription as access the wizard does not manage", async () => {
    const inherited = grant(
      hubPrincipalId,
      "Storage Blob Data Contributor",
      `/subscriptions/${subscriptionId}`,
    )

    const problems = await verifyShareGrants(
      azure([acrPull(), readerExports()], [hubWriter(), inherited]),
      expected,
    )

    expect(problems).toEqual([expect.stringContaining(`does not manage: ${inherited.id}`)])
  })

  it.each([
    ["no", () => []],
    ["two", () => [hubWriter(), hubWriter()]],
  ])("flags %s Hub writer grants when Hub writes exports", async (_, hub) => {
    const problems = await verifyShareGrants(azure([acrPull(), readerExports()], hub()), expected)

    expect(problems).toEqual([
      expect.stringContaining("does not have exactly one Storage Blob Data Contributor grant"),
    ])
  })

  it("before a change, skips missing grants but still flags a reader grant that may list exports", async () => {
    const check = (reader: ReturnType<typeof grant>[]) =>
      verifyShareGrants(azure(reader, []), expected, { unexpectedOnly: true })
    // A matching grant through one of the reader's groups still reaches the exports.
    const unconditioned = readerExports(groupId, null)

    await expect(check([])).resolves.toEqual([])
    await expect(check([acrPull(), unconditioned])).resolves.toEqual([
      expect.stringContaining(`${unconditioned.id} does not deny blob listing`),
    ])
  })
})
