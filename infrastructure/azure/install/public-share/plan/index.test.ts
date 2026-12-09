import { describe, expect, it } from "vitest"

import { allowedShareDeletion, validatePublicSharePlan } from "./index.ts"

function change(address: string, actions: string[], extra: Record<string, unknown> = {}) {
  return { address, change: { actions, ...extra } }
}

const plan = (...resource_changes: unknown[]) => ({ resource_changes })

const kept = [
  "azurerm_resource_group.share",
  "azurerm_storage_account.exports",
  "azurerm_storage_container.exports",
  "azurerm_container_app_environment.share",
  "azurerm_user_assigned_identity.reader",
]

describe("validatePublicSharePlan", () => {
  it("accepts a first opt-in that creates the storage, reader, grants, and custom domain", () => {
    const creations = [
      ...kept,
      "azurerm_container_app.reader[0]",
      "azurerm_role_assignment.image_pull[0]",
      "azurerm_role_assignment.reader_exports[0]",
      "azurerm_container_app_custom_domain.reader[0]",
      "azurerm_role_assignment.writer[0]",
    ].map((address) => change(address, ["create"]))

    expect(() => validatePublicSharePlan(plan(...creations))).not.toThrow()
  })

  it("accepts a rollback that deletes the reader app, its grants, the custom domain, and Hub's grant", () => {
    const deletions = [
      "azurerm_container_app.reader[0]",
      "azurerm_role_assignment.image_pull[0]",
      "azurerm_role_assignment.reader_exports[0]",
      "azurerm_container_app_custom_domain.reader[0]",
      "azurerm_role_assignment.writer[0]",
    ].map((address) => change(address, ["delete"]))

    expect(() =>
      validatePublicSharePlan(
        plan(...deletions, ...kept.map((address) => change(address, ["no-op"]))),
      ),
    ).not.toThrow()
    expect(deletions.every(allowedShareDeletion)).toBe(true)
  })

  it("accepts disabling the reader in place", () => {
    expect(() =>
      validatePublicSharePlan(
        plan(
          change("azurerm_container_app.reader[0]", ["update"]),
          change("azurerm_role_assignment.writer[0]", ["delete"]),
        ),
      ),
    ).not.toThrow()
  })

  it.each(
    kept.flatMap(
      (address) =>
        [
          [address, ["delete"]],
          [address, ["delete", "create"]],
          [address, ["create", "delete"]],
          [address, ["update"]],
        ] as const,
    ),
  )("blocks %s with %j so exports are never lost or rewritten", (address, actions) => {
    const destructive = change(address, [...actions])

    expect(() => validatePublicSharePlan(plan(destructive))).toThrow(/blocked/)
    expect(allowedShareDeletion(destructive)).toBe(false)
  })

  it.each([
    ["replacing the reader app", [change("azurerm_container_app.reader[0]", ["delete", "create"])]],
    ["updating a grant", [change("azurerm_role_assignment.reader_exports[0]", ["update"])]],
    ["replacing Hub's grant", [change("azurerm_role_assignment.writer[0]", ["delete", "create"])]],
    [
      "an import",
      [change("azurerm_role_assignment.writer[0]", ["no-op"], { importing: { id: "/existing" } })],
    ],
    [
      "a move",
      [
        {
          ...change("azurerm_container_app.reader[0]", ["no-op"]),
          previous_address: "azurerm_container_app.reader",
        },
      ],
    ],
    [
      "a resource outside public sharing",
      [change("azurerm_role_assignment.hub_storage", ["create"])],
    ],
    [
      "a duplicate address",
      [
        change("azurerm_container_app.reader[0]", ["create"]),
        change("azurerm_container_app.reader[0]", ["no-op"]),
      ],
    ],
  ])("blocks %s", (_, changes) => {
    expect(() => validatePublicSharePlan(plan(...changes))).toThrow(/blocked/)
  })

  it.each([
    ["no resource changes list", {}],
    ["deferred changes", { complete: false, resource_changes: [] }],
    ["errors", { errored: true, resource_changes: [] }],
  ])("blocks a plan with %s", (_, value) => {
    expect(() => validatePublicSharePlan(value)).toThrow(/blocked/)
  })
})
