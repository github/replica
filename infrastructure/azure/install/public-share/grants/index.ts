import {
  deniesListing,
  effectiveGrants,
  reaches,
  sameResource as same,
} from "../../effective-grants/index.ts"
import type { ReaderMode } from "../../private-preview/settings/index.ts"

export interface ExpectedShareGrants {
  subscriptionId: string
  reader: ReaderMode
  // Absent before the reader identity exists.
  readerPrincipalId?: string
  hubPrincipalId: string
  writer: boolean
  acrId: string
  containerId: string
}

const writerRole = "Storage Blob Data Contributor"

// Checks role, scope, and the reader's listing condition, not only role names.
export async function verifyShareGrants(
  read: (...args: string[]) => Promise<unknown>,
  expected: ExpectedShareGrants,
  // Before a change, only grants the wizard would never create are problems.
  { unexpectedOnly = false }: { unexpectedOnly?: boolean } = {},
): Promise<string[]> {
  const problems: string[] = []
  const reader = expected.readerPrincipalId
    ? await effectiveGrants(read, expected.subscriptionId, expected.readerPrincipalId)
    : []
  const wanted: [string, string, (grant: Parameters<typeof deniesListing>[0]) => boolean][] =
    expected.reader === "absent"
      ? []
      : [
          ["AcrPull", expected.acrId, () => true],
          ["Storage Blob Data Reader", expected.containerId, deniesListing],
        ]
  for (const grant of reader) {
    const match = wanted.find(
      ([role, scope]) => grant.roleDefinitionName === role && same(grant.scope, scope),
    )
    if (!match) problems.push(`The share reader identity has an unexpected grant: ${grant.id}.`)
    // Even before a change: an unconditioned grant, such as one through a group, must not survive.
    else if (!match[2](grant))
      problems.push(
        `The share reader grant ${grant.id} does not deny blob listing with condition version 2.0.`,
      )
  }
  for (const [role, scope] of unexpectedOnly || !expected.readerPrincipalId ? [] : wanted)
    if (!reader.some((grant) => grant.roleDefinitionName === role && same(grant.scope, scope)))
      problems.push(`The share reader identity is missing ${role} on ${scope}.`)
  const hub = (
    await effectiveGrants(read, expected.subscriptionId, expected.hubPrincipalId)
  ).filter((grant) => reaches(grant.scope, expected.containerId))
  const writers = hub.filter(
    (grant) =>
      grant.roleDefinitionName === writerRole &&
      same(grant.scope, expected.containerId) &&
      same(grant.principalId, expected.hubPrincipalId),
  )
  for (const grant of hub)
    if (!expected.writer || !writers.includes(grant))
      problems.push(
        `The Hub identity has access to the export container that the wizard does not manage: ${grant.id}.`,
      )
  if (!unexpectedOnly && expected.writer && writers.length !== 1)
    problems.push(
      `The Hub identity does not have exactly one ${writerRole} grant on the export container.`,
    )
  return problems
}
