import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

// Terraform's built-in provider needs no download or credentials, and Terraform marshals its saved state the same way
// as AzureRM's. The saved attribute stands for one that an earlier provider version recorded and the current one removed.
const configuration = `
resource "terraform_data" "kept" {
  input = "kept"
}

resource "terraform_data" "target" {
  input = "target"
}
`
const earlierState = {
  version: 4,
  terraform_version: "1.13.4",
  serial: 1,
  lineage: "00000000-0000-4000-8000-000000000001",
  outputs: {},
  resources: [
    {
      mode: "managed",
      type: "terraform_data",
      name: "kept",
      provider: 'provider["terraform.io/builtin/terraform"]',
      instances: [
        {
          schema_version: 0,
          attributes: {
            id: "kept",
            input: { value: "kept", type: "string" },
            output: { value: "kept", type: "string" },
            triggers_replace: null,
            termination_grace_period_seconds: 30,
          },
          sensitive_attributes: [],
        },
      ],
    },
  ],
}

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), "earlier-provider-state-"))
  writeFileSync(join(directory, "main.tf"), configuration)
  writeFileSync(join(directory, "terraform.tfstate"), JSON.stringify(earlierState))
  const terraform = (...args) => {
    const result = spawnSync("terraform", [`-chdir=${directory}`, ...args], {
      encoding: "utf8",
      env: { ...process.env, TF_DATA_DIR: join(directory, ".terraform"), TF_IN_AUTOMATION: "1" },
    })
    assert.ifError(result.error)
    return result
  }
  const succeeds = (...args) => {
    const result = terraform(...args)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  succeeds("init", "-input=false", "-no-color")
  return {
    directory,
    terraform,
    succeeds,
    remove: () => rmSync(directory, { recursive: true, force: true }),
  }
}

test("a targeted plan cannot be shown while untargeted resources keep earlier provider state", (t) => {
  const { terraform, succeeds, remove } = workspace()
  t.after(remove)
  succeeds(
    "plan",
    "-input=false",
    "-no-color",
    "-target=terraform_data.target",
    "-out=targeted.tfplan",
  )

  const shown = terraform("show", "-json", "targeted.tfplan")
  assert.notEqual(shown.status, 0)
  assert.match(
    shown.stderr,
    /error marshaling prior state: unsupported attribute "termination_grace_period_seconds"/,
  )
})

test("a refresh-only apply that changes no resources lets the targeted plan be shown", (t) => {
  const { directory, terraform, succeeds, remove } = workspace()
  t.after(remove)
  succeeds("plan", "-refresh-only", "-input=false", "-no-color", "-out=refresh.tfplan")
  const refresh = JSON.parse(succeeds("show", "-json", "refresh.tfplan"))
  assert.deepEqual(
    (refresh.resource_changes ?? []).filter(({ change }) =>
      change.actions.some((action) => action !== "no-op"),
    ),
    [],
  )
  succeeds("apply", "-input=false", "-no-color", "refresh.tfplan")
  assert.doesNotMatch(
    readFileSync(join(directory, "terraform.tfstate"), "utf8"),
    /termination_grace_period_seconds/,
  )

  succeeds(
    "plan",
    "-input=false",
    "-no-color",
    "-target=terraform_data.target",
    "-out=targeted.tfplan",
  )
  const targeted = terraform("show", "-json", "targeted.tfplan")
  assert.equal(targeted.status, 0, targeted.stderr)
  assert.deepEqual(
    JSON.parse(targeted.stdout).resource_changes.map(({ address, change }) => [
      address,
      change.actions,
    ]),
    [["terraform_data.target", ["create"]]],
  )
})
