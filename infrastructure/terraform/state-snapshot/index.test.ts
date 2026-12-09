import { describe, expect, it } from "vitest"

import { snapshotFromState } from "./index.ts"

const provider = 'provider["registry.terraform.io/hashicorp/azurerm"]'
const lineage = "11111111-1111-4111-8111-111111111111"
const principal = "22222222-2222-4222-8222-222222222222"
const vault =
  "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/sample-foundation/providers/Microsoft.KeyVault/vaults/samplevault"
const app = {
  id: "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/sample/providers/Microsoft.App/containerApps/sample-hub",
  template: [
    {
      container: [
        {
          name: "hub",
          image: `registry.azurecr.io/hub@sha256:${"a".repeat(64)}`,
          // Recorded by azurerm 4.x; azurerm 5 removed it, so `terraform show -json` can no longer decode this state.
          liveness_probe: [{ port: 3000, transport: "HTTP", termination_grace_period_seconds: 0 }],
        },
      ],
    },
  ],
}
const installation = { app_id: app.id, storage_account: "samplehub" }

describe("snapshotFromState", () => {
  it("lists saved resources and outputs by address without decoding them with the installed provider", () => {
    const snapshot = snapshotFromState({
      version: 4,
      terraform_version: "1.13.0",
      serial: 12,
      lineage,
      outputs: {
        installation: {
          value: installation,
          type: ["object", { app_id: "string", storage_account: "string" }],
        },
      },
      resources: [
        {
          mode: "data",
          type: "azurerm_client_config",
          name: "current",
          provider,
          instances: [
            {
              schema_version: 0,
              attributes: { tenant_id: "00000000-0000-0000-0000-000000000002" },
            },
          ],
        },
        {
          mode: "managed",
          type: "azurerm_user_assigned_identity",
          name: "hub",
          provider,
          instances: [
            {
              schema_version: 1,
              attributes: { principal_id: principal },
              sensitive_attributes: [],
            },
          ],
        },
        {
          mode: "managed",
          type: "azurerm_container_app",
          name: "hub",
          provider,
          instances: [
            {
              index_key: 0,
              schema_version: 0,
              attributes: app,
              sensitive_attributes: [],
              dependencies: ["azurerm_user_assigned_identity.hub"],
            },
          ],
        },
        {
          mode: "managed",
          type: "azurerm_role_assignment",
          name: "runtime_secrets",
          provider,
          instances: [
            {
              index_key: vault,
              schema_version: 0,
              attributes: { scope: vault, principal_id: principal },
            },
          ],
        },
        {
          module: "module.network",
          mode: "managed",
          type: "azurerm_virtual_network",
          name: "main",
          provider,
          instances: [{ schema_version: 0, attributes: { name: "sample-network" } }],
        },
      ],
    })

    expect(snapshot).toMatchObject({
      format_version: "1.0",
      values: {
        outputs: { installation: { value: installation, sensitive: false } },
        root_module: {
          resources: [
            {
              address: "data.azurerm_client_config.current",
              mode: "data",
              type: "azurerm_client_config",
              name: "current",
              values: { tenant_id: "00000000-0000-0000-0000-000000000002" },
            },
            {
              address: "azurerm_user_assigned_identity.hub",
              mode: "managed",
              type: "azurerm_user_assigned_identity",
              name: "hub",
              values: { principal_id: principal },
            },
            {
              address: "azurerm_container_app.hub[0]",
              mode: "managed",
              type: "azurerm_container_app",
              name: "hub",
              index: 0,
              values: app,
            },
            {
              address: `azurerm_role_assignment.runtime_secrets["${vault}"]`,
              mode: "managed",
              type: "azurerm_role_assignment",
              name: "runtime_secrets",
              index: vault,
              values: { scope: vault, principal_id: principal },
            },
          ],
          child_modules: [
            {
              address: "module.network",
              resources: [
                {
                  address: "module.network.azurerm_virtual_network.main",
                  values: { name: "sample-network" },
                },
              ],
            },
          ],
        },
      },
    })
  })

  it("returns no values for an empty state, as Terraform does", () => {
    expect(
      snapshotFromState({
        version: 4,
        terraform_version: "1.13.0",
        serial: 0,
        lineage,
        outputs: {},
        resources: [],
      }),
    ).toEqual({ format_version: "1.0" })
  })

  it.each([
    ["no state", null],
    ["an older state format", { version: 3, lineage, serial: 1, modules: [] }],
    ["unlisted resources", { version: 4, lineage, serial: 1, resources: {} }],
    [
      "a resource without instances",
      {
        version: 4,
        lineage,
        serial: 1,
        resources: [{ mode: "managed", type: "azurerm_container_app", name: "hub" }],
      },
    ],
    [
      "a resource without a name",
      {
        version: 4,
        lineage,
        serial: 1,
        resources: [{ mode: "managed", type: "azurerm_container_app", instances: [] }],
      },
    ],
  ])("rejects %s", (_, raw) => {
    expect(() => snapshotFromState(raw)).toThrow("Saved Terraform state has an unexpected shape.")
  })
})
