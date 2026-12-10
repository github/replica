import { describe, expect, it } from "vitest"

import { changesAccessCondition } from "./index.ts"

const grant = {
  scope:
    "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/sample/providers/Microsoft.Storage/storageAccounts/samplehub",
  principal_id: "11111111-1111-4111-8111-111111111111",
  role_definition_name: "Storage Blob Data Contributor",
}
const condition = {
  condition:
    "@Resource[Microsoft.Storage/storageAccounts/blobServices/containers:name] StringEquals 'artifacts'",
  condition_version: "2.0",
}
const unconditioned = { condition: null, condition_version: null }

describe("changesAccessCondition", () => {
  it.each([
    [
      "removes a role assignment's condition",
      { ...grant, ...condition },
      { ...grant, ...unconditioned },
    ],
    [
      "adds a role assignment condition",
      { ...grant, ...unconditioned },
      { ...grant, ...condition },
    ],
    [
      "changes only the condition version",
      { ...grant, ...condition },
      { ...grant, ...condition, condition_version: "1.0" },
    ],
  ])("flags an update that %s", (_, before, after) => {
    expect(
      changesAccessCondition({
        type: "azurerm_role_assignment",
        change: { actions: ["update"], before, after },
      }),
    ).toBe(true)
  })

  it.each([
    [
      "a role assignment update that keeps its condition",
      "azurerm_role_assignment",
      ["update"],
      { ...grant, ...condition },
      { ...grant, ...condition, principal_id: "22222222-2222-4222-8222-222222222222" },
    ],
    [
      "an unconditioned role assignment whose missing condition is reported as empty",
      "azurerm_role_assignment",
      ["update"],
      { ...grant, ...unconditioned },
      { ...grant, condition: "", condition_version: "" },
    ],
    [
      "another resource type's condition attribute",
      "azurerm_policy_assignment",
      ["update"],
      { condition: "a" },
      { condition: "b" },
    ],
    [
      "creating a conditioned role assignment",
      "azurerm_role_assignment",
      ["create"],
      null,
      { ...grant, ...condition },
    ],
  ])("ignores %s", (_, type, actions, before, after) => {
    expect(changesAccessCondition({ type, change: { actions, before, after } })).toBe(false)
  })
})
