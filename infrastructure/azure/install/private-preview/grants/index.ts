import {
  deniesListing as listingDenied,
  effectiveGrants,
  reaches as reachesResource,
  sameResource as same,
  type Assignment,
} from "../../effective-grants/index.ts"
import type { ReaderMode } from "../settings/index.ts"

export interface ExpectedGrants {
  subscriptionId: string
  reader: ReaderMode
  // Absent before the reader identity exists.
  readerPrincipalId?: string
  hubPrincipalId: string
  writer: boolean
  writerRole: string
  acrId: string
  containerId: string
  secretScope?: string
}

// Checks role, scope, and the ABAC condition and version of every grant, not only role names.
export async function verifyPreviewGrants(
  read: (...args: string[]) => Promise<unknown>,
  expected: ExpectedGrants,
  // Before a change, only grants the wizard would never create are problems.
  { unexpectedOnly = false }: { unexpectedOnly?: boolean } = {},
): Promise<string[]> {
  const problems: string[] = []
  const effective = (principalId: string) =>
    effectiveGrants(read, expected.subscriptionId, principalId)
  const reader = expected.readerPrincipalId ? await effective(expected.readerPrincipalId) : []
  const wanted: [string, string, (grant: Assignment) => boolean][] = []
  if (expected.reader !== "absent") {
    wanted.push(["AcrPull", expected.acrId, () => true])
    wanted.push(["Storage Blob Data Reader", expected.containerId, listingDenied])
  }
  if (expected.reader === "enabled" && expected.secretScope)
    wanted.push(["Key Vault Secrets User", expected.secretScope, () => true])
  for (const grant of reader) {
    const match = wanted.find(
      ([role, scope]) => grant.roleDefinitionName === role && same(grant.scope, scope),
    )
    if (!match) problems.push(`The reader identity has an unexpected grant: ${grant.id}.`)
    else if (!unexpectedOnly && !match[2](grant))
      problems.push(
        `The reader grant ${grant.id} does not deny blob listing with condition version 2.0.`,
      )
  }
  for (const [role, scope] of unexpectedOnly || !expected.readerPrincipalId ? [] : wanted)
    if (!reader.some((grant) => grant.roleDefinitionName === role && same(grant.scope, scope)))
      problems.push(`The reader identity is missing ${role} on ${scope}.`)
  // Any Hub grant at the container or one of its parents reaches the published Builds.
  const reaches = (scope: string) => reachesResource(scope, expected.containerId)
  const hub = (await effective(expected.hubPrincipalId)).filter((grant) => reaches(grant.scope))
  const writers = hub.filter(
    (grant) =>
      grant.roleDefinitionName === expected.writerRole &&
      same(grant.scope, expected.containerId) &&
      same(grant.principalId, expected.hubPrincipalId),
  )
  for (const grant of hub)
    if (!expected.writer || !writers.includes(grant))
      problems.push(
        `The Hub identity has access to the private preview container that the wizard does not manage: ${grant.id}.`,
      )
  if (!unexpectedOnly && expected.writer && (writers.length !== 1 || !listingDenied(writers[0]!)))
    problems.push(
      "The Hub identity does not have exactly one listing-denied private preview writer grant.",
    )
  return problems
}
