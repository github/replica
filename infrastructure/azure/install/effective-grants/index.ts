import { listingDeniedCondition } from "../private-preview/plan/index.ts"

export interface Assignment {
  id: string
  scope: string
  principalId: string
  roleDefinitionName: string
  condition: string | null
  conditionVersion: string | null
}

const query =
  "[].{id:id,scope:scope,principalId:principalId,roleDefinitionName:roleDefinitionName,condition:condition,conditionVersion:conditionVersion}"

export const sameResource = (left: string, right: string) =>
  left.replace(/\/+$/, "").toLowerCase() === right.replace(/\/+$/, "").toLowerCase()

const compact = (value: string | null) => value?.replace(/\s+/g, "") ?? ""
export const deniesListing = (grant: Assignment) =>
  compact(grant.condition) === compact(listingDeniedCondition) && grant.conditionVersion === "2.0"

// Any grant at the resource or one of its parents, including management groups, reaches it.
export function reaches(scope: string, resourceId: string) {
  const parent = scope.replace(/\/+$/, "").toLowerCase()
  const resource = resourceId.toLowerCase()
  return (
    !parent.startsWith("/subscriptions/") ||
    resource === parent ||
    resource.startsWith(`${parent}/`)
  )
}

/*
 * Every role assignment that applies to a principal, including grants to groups that contain it.
 * --all does not inspect parent management groups; a scoped query does not inspect children.
 */
export async function effectiveGrants(
  read: (...args: string[]) => Promise<unknown>,
  subscriptionId: string,
  principalId: string,
): Promise<Assignment[]> {
  const list = async (...args: string[]) => {
    const value = await read(
      "role",
      "assignment",
      "list",
      ...args,
      "--fill-principal-name",
      "false",
      "--query",
      query,
    )
    if (
      !Array.isArray(value) ||
      value.some(
        (item) =>
          !item ||
          typeof item.id !== "string" ||
          typeof item.scope !== "string" ||
          typeof item.principalId !== "string" ||
          typeof item.roleDefinitionName !== "string",
      )
    )
      throw new Error("Grants could not be verified: Azure returned incomplete role assignments.")
    return value as Assignment[]
  }
  return [
    ...(await list("--assignee-object-id", principalId, "--all", "--include-groups")),
    ...(await list(
      "--assignee-object-id",
      principalId,
      "--scope",
      `/subscriptions/${subscriptionId}`,
      "--include-inherited",
      "--include-groups",
    )),
  ].filter(
    (grant, index, all) => all.findIndex((other) => sameResource(other.id, grant.id)) === index,
  )
}
