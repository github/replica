import assert from "node:assert/strict"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join, resolve } from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { parse, stringify } from "yaml"

import { checkWorkflows } from "."
import type { Workflow } from "./types.ts"

const root = resolve(import.meta.dirname, "../..")
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function fixture() {
  const directory = mkdtempSync(join(root, ".workflows-test-"))
  directories.push(directory)
  mkdirSync(join(directory, ".github"), { recursive: true })
  cpSync(join(root, ".github/workflows"), join(directory, ".github/workflows"), { recursive: true })
  for (const path of ["starters/catalog.tsv", "scripts/check-starter.sh"]) {
    mkdirSync(join(directory, path, ".."), { recursive: true })
    cpSync(join(root, path), join(directory, path))
  }
  const starters = readFileSync(join(root, "starters/catalog.tsv"), "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("\t")[1])
  for (const project of [
    "hub",
    ...starters,
    "actions/build",
    "packages/learning",
    "packages/review",
    "scripts",
  ]) {
    mkdirSync(join(directory, project), { recursive: true })
    for (const name of ["package.json", "package-lock.json"]) {
      cpSync(join(root, project, name), join(directory, project, name))
    }
  }
  return directory
}

function deploymentFixture() {
  const directory = fixture()
  const path = join(directory, ".github/workflows/hub-azure-deploy.yml")
  const workflow = parse(readFileSync(path, "utf8")) as Workflow
  return { directory, path, workflow }
}

type TrustedWorkflow = {
  name?: string
  on?: Record<string, unknown>
  permissions?: Record<string, string>
  concurrency?: { "cancel-in-progress"?: boolean }
  jobs: Record<
    string,
    {
      name?: string
      permissions?: Record<string, string>
      concurrency?: { "cancel-in-progress"?: boolean }
      strategy?: { matrix?: Record<string, unknown> }
      steps?: Array<{
        name?: string
        uses?: string
        with?: Record<string, string | number | boolean>
        env?: Record<string, string>
        run?: string
      }>
    }
  >
}

function publisherFixture() {
  const directory = fixture()
  const workflowsDirectory = join(directory, ".github/workflows")
  const paths = readdirSync(workflowsDirectory)
    .filter((name) => name.endsWith(".yml"))
    .map((name) => join(workflowsDirectory, name))
  const matches = paths.filter((path) => {
    const workflow = parse(readFileSync(path, "utf8")) as TrustedWorkflow
    return workflow.on && "workflow_run" in workflow.on && workflow.name === "Journey evidence CI"
  })
  assert.equal(matches.length, 1, "Expected one trusted journey evidence publisher")
  const path = matches[0]!
  const workflow = parse(readFileSync(path, "utf8")) as TrustedWorkflow
  return { directory, path, workflow }
}

describe("checkWorkflows()", () => {
  it("accepts the committed independent checks on both supported Node versions", () => {
    expect(() => checkWorkflows(root)).not.toThrow()
  })

  it("rejects Hub checks without the learning runtime", () => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/hub-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    assert(workflow.jobs.check.steps)
    workflow.jobs.check.steps = workflow.jobs.check.steps.filter(
      (step) =>
        step.run !== "npm ci --prefix ../packages/learning --ignore-scripts --engine-strict",
    )
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/learning runtime/)
  })

  it("rejects automatic flow recording outside the evidence job", () => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/hub-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    assert(workflow.jobs.check.steps)
    workflow.jobs.check.steps.push({
      if: "env.RUN_CHECKS == 'true'",
      run: "npm run test:flows -- -t changed journey",
    })
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/only in the read-only evidence job/)
  })

  it.each(["windows-extension", "windows-hub-setup"])(
    "rejects running the %s job on Ubuntu",
    (id) => {
      const directory = fixture()
      const path = join(directory, ".github/workflows/hub-ci.yml")
      const workflow = parse(readFileSync(path, "utf8")) as Workflow
      workflow.jobs[id]["runs-on"] = "ubuntu-latest"
      writeFileSync(path, stringify(workflow))
      expect(() => checkWorkflows(directory)).toThrow(/native Windows runner/)
    },
  )

  it("rejects an aggregate result gate", () => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/hub-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    workflow.jobs.result = {
      needs: ["check", "integration"],
      steps: [{ run: "exit 0" }],
    }
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/hub-ci/)
  })

  it.each(["if", "needs"] as const)("rejects job-level %s that could skip checks", (key) => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/actions-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    workflow.jobs.test[key] = key === "if" ? "${{ false }}" : "changes"
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/actions-ci\/test/)
  })

  it.each(["pull_request", "push"] as const)("rejects %s path filters", (event) => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/starter-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    assert(workflow.on)
    workflow.on[event] = { ...workflow.on[event], paths: ["starters/**"] }
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/starter-ci/)
  })

  it.each([
    {
      name: "Hub using the Canvas output",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.check.env && workflow.jobs.integration.env)
        workflow.jobs.check.env.RUN_CHECKS = workflow.jobs.integration.env.RUN_CHECKS
      },
    },
    {
      name: "Canvas silently skipping after detection fails",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.integration.env)
        workflow.jobs.integration.env.RUN_CHECKS = "${{ needs.changes.outputs.canvas == 'true' }}"
      },
    },
    {
      name: "a job-level skip that hides matrix check names",
      mutate(workflow: Workflow) {
        workflow.jobs.check.if = "${{ !cancelled() && needs.changes.outputs.hub == 'true' }}"
      },
    },
    {
      name: "an ungated step",
      mutate(workflow: Workflow) {
        const step = workflow.jobs.integration.steps?.at(-1)
        assert(step)
        delete step.if
      },
    },
    {
      name: "PostgreSQL starting for skipped checks",
      mutate(workflow: Workflow) {
        const postgres = workflow.jobs.check.services?.postgres
        assert(postgres)
        postgres.image =
          "${{ matrix.command == 'test:database' && format('postgres:{0}', matrix.postgres) || '' }}"
      },
    },
    {
      name: "conditional detection",
      mutate(workflow: Workflow) {
        workflow.jobs.changes.if = "${{ false }}"
      },
    },
    {
      name: "missing full Git history",
      mutate(workflow: Workflow) {
        const checkout = workflow.jobs.changes.steps?.find((step) =>
          step.uses?.startsWith("actions/checkout@"),
        )
        assert(checkout?.with)
        delete checkout.with["fetch-depth"]
      },
    },
    {
      name: "missing Canvas output",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.changes.outputs)
        delete workflow.jobs.changes.outputs.canvas
      },
    },
    {
      name: "required checks affected by journey selection errors",
      mutate(workflow: Workflow) {
        const journeys = workflow.jobs.changes.steps?.find((step) => step.id === "journeys")
        assert(journeys)
        delete journeys["continue-on-error"]
      },
    },
    {
      name: "pushes reporting no changes",
      mutate(workflow: Workflow) {
        const detection = workflow.jobs.changes.steps?.find((step) => step.id === "changes")
        assert(detection?.run)
        detection.run = detection.run.replace("hub=true", "hub=false")
      },
    },
  ])("rejects Hub change detection with $name", ({ mutate }) => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/hub-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    mutate(workflow)
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow()
  })

  it("rejects a starter matrix that differs from the catalog", () => {
    const directory = fixture()
    writeFileSync(
      join(directory, "starters/catalog.tsv"),
      `${readFileSync(join(root, "starters/catalog.tsv"), "utf8")}extra\tstarters/extra\tExtra\tAn extra app.\n`,
    )
    mkdirSync(join(directory, "starters/extra"), { recursive: true })
    for (const name of ["package.json", "package-lock.json"]) {
      cpSync(join(root, "starters/minimal", name), join(directory, "starters/extra", name))
    }
    expect(() => checkWorkflows(directory)).toThrow(/starters\/catalog.tsv/)
  })

  it("rejects starter checks that install without engine enforcement", () => {
    const directory = fixture()
    const path = join(directory, "scripts/check-starter.sh")
    writeFileSync(path, readFileSync(path, "utf8").replace("npm ci --engine-strict", "npm ci"))
    expect(() => checkWorkflows(directory)).toThrow(/starter-ci\/test: enforce dependency engines/)
  })

  it.each([
    "npm ci --prefix actions/build",
    "npm ci --prefix scripts",
    "playwright install",
    "npm run test:starter-accessibility",
    "node scripts/check-starter-accessibility/index.mjs",
  ])("rejects Starter CI without %s", (command) => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/starter-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    assert(workflow.jobs.test.steps)
    workflow.jobs.test.steps = workflow.jobs.test.steps.filter(
      (step) => !step.run?.includes(command),
    )
    writeFileSync(path, stringify(workflow))
    expect(() => checkWorkflows(directory)).toThrow(/missing accessibility prerequisite or check/)
  })

  it.each([
    "same-job screenshots",
    "missing dependency",
    "missing publish action",
    "build-only omitted",
    "build-only disabled",
    "build in screenshot job",
  ])("rejects a build smoke workflow with %s", (regression) => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/actions-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    const { publish, screenshots } = workflow.jobs
    assert(publish?.steps && screenshots?.steps)
    const publishAction = publish.steps.find((step) => step.uses === "./actions/build/publish")
    const buildAction = publish.steps.find((step) => step.uses === "./actions/build")
    assert(publishAction && buildAction?.with)
    if (regression === "same-job screenshots") {
      publish.steps.push({ uses: "./actions/build/screenshots" })
    } else if (regression === "missing dependency") {
      delete screenshots.needs
    } else if (regression === "missing publish action") {
      publishAction.uses = "./actions/build"
    } else if (regression === "build in screenshot job") {
      screenshots.steps.push({ uses: "./actions/build", with: { "build-only": "true" } })
    } else if (regression === "build-only omitted") {
      delete buildAction.with["build-only"]
    } else {
      buildAction.with["build-only"] = "false"
    }
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })

  it("rejects missing supported Node versions and required commands", () => {
    for (const mutation of [
      (workflow: Workflow) => {
        assert(workflow.jobs.check.strategy)
        workflow.jobs.check.strategy.matrix.node = [24]
      },
      (workflow: Workflow) => {
        assert(workflow.jobs.check.strategy)
        workflow.jobs.check.strategy.matrix.command.pop()
      },
    ]) {
      const directory = fixture()
      const path = join(directory, ".github/workflows/hub-ci.yml")
      const workflow = parse(readFileSync(path, "utf8")) as Workflow
      mutation(workflow)
      writeFileSync(path, stringify(workflow))
      expect(() => checkWorkflows(directory)).toThrow()
    }
  })

  it.each([
    {
      name: "a push trigger",
      mutate(workflow: Workflow) {
        assert(workflow.on)
        workflow.on.push = { branches: ["main"] }
      },
    },
    {
      name: "a different GitHub Environment",
      mutate(workflow: Workflow) {
        workflow.jobs.deploy.environment = "production"
      },
    },
    {
      name: "read-only OIDC permissions",
      mutate(workflow: Workflow) {
        assert(workflow.permissions)
        workflow.permissions["id-token"] = "read"
      },
    },
    {
      name: "cancellation of an in-progress deployment",
      mutate(workflow: Workflow) {
        assert(workflow.concurrency)
        workflow.concurrency["cancel-in-progress"] = true
      },
    },
    {
      name: "a GitHub secret reference",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.deploy.steps)
        workflow.jobs.deploy.steps[0].env = { TOKEN: "${{ secrets.AZURE_TOKEN }}" }
      },
    },
    {
      name: "non-OIDC Azure credentials",
      mutate(workflow: Workflow) {
        const login = workflow.jobs.deploy.steps?.find((step) =>
          step.uses?.startsWith("azure/login@"),
        )
        assert(login?.with)
        login.with["client-id"] = "${{ secrets.AZURE_CLIENT_ID }}"
      },
    },
    {
      name: "a mutable Azure login reference",
      mutate(workflow: Workflow) {
        const login = workflow.jobs.deploy.steps?.find((step) =>
          step.uses?.startsWith("azure/login@"),
        )
        assert(login)
        login.uses = "azure/login@v3"
      },
    },
    {
      name: "a direct bootstrap instead of the serialized release path",
      mutate(workflow: Workflow) {
        const release = workflow.jobs.deploy.steps?.find((step) =>
          step.run?.includes("deploy-hub/index.ts release"),
        )
        assert(release?.run)
        release.run = release.run.replace(
          "deploy-hub/index.ts release",
          "deploy-hub/index.ts bootstrap",
        )
      },
    },
    ...["HUB_PRIVATE_PREVIEW_", "HUB_PUBLIC_SHARE_"].map((prefix) => ({
      name: `a release that does not recheck the copied ${prefix} settings`,
      mutate(workflow: Workflow) {
        const release = workflow.jobs.deploy.steps?.find((step) =>
          step.run?.includes("deploy-hub/index.ts release"),
        )
        assert(release?.run)
        const mutated = release.run.replace(
          `--keep-live-prefix ${prefix}`,
          "--keep-live-prefix HUB_OTHER_",
        )
        assert.notEqual(mutated, release.run)
        release.run = mutated
      },
    })),
    {
      name: "deployment configuration that drops the preserved storage principal",
      mutate(workflow: Workflow) {
        const configuration = workflow.jobs.deploy.steps?.find(
          (step) => step.name === "Prepare non-secret deployment configuration",
        )
        assert(configuration?.run)
        const mutated = configuration.run.replace(
          /deployment_storage_principal_id: required\([\s\S]*?\),\n\s*runtime_database_secret:/,
          "runtime_database_secret:",
        )
        assert.notEqual(mutated, configuration.run)
        configuration.run = mutated
      },
    },
    {
      name: "deployment configuration that drops non-secret runtime settings",
      mutate(workflow: Workflow) {
        const configuration = workflow.jobs.deploy.steps?.find(
          (step) => step.name === "Prepare non-secret deployment configuration",
        )
        assert(configuration?.run)
        const mutated = configuration.run.replace("runtime_environment_variables: environment,", "")
        assert.notEqual(mutated, configuration.run)
        configuration.run = mutated
      },
    },
    {
      name: "a missing protected runtime environment mapping",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.deploy.env)
        delete workflow.jobs.deploy.env.AZURE_RUNTIME_ENVIRONMENT_JSON
      },
    },
    {
      name: "a missing protected runtime secret-reference mapping",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.deploy.env)
        delete workflow.jobs.deploy.env.AZURE_RUNTIME_SECRET_REFERENCES_JSON
      },
    },
    {
      name: "runtime environment generation that defaults a missing mapping",
      mutate(workflow: Workflow) {
        const configuration = workflow.jobs.deploy.steps?.find(
          (step) => step.name === "Prepare non-secret deployment configuration",
        )
        assert(configuration?.run)
        const mutated = configuration.run.replace(
          'record("AZURE_RUNTIME_ENVIRONMENT_JSON", true)',
          'record("AZURE_RUNTIME_ENVIRONMENT_JSON")',
        )
        assert.notEqual(mutated, configuration.run)
        configuration.run = mutated
      },
    },
    {
      name: "runtime secret-reference generation that defaults a missing mapping",
      mutate(workflow: Workflow) {
        const configuration = workflow.jobs.deploy.steps?.find(
          (step) => step.name === "Prepare non-secret deployment configuration",
        )
        assert(configuration?.run)
        const mutated = configuration.run.replace(
          'record("AZURE_RUNTIME_SECRET_REFERENCES_JSON", true)',
          'record("AZURE_RUNTIME_SECRET_REFERENCES_JSON")',
        )
        assert.notEqual(mutated, configuration.run)
        configuration.run = mutated
      },
    },
    {
      name: "a missing protected installation-settings mapping",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.deploy.env)
        delete workflow.jobs.deploy.env.AZURE_INSTALLATION_SETTINGS_JSON
      },
    },
    {
      name: "a missing named GitHub App coordinate",
      mutate(workflow: Workflow) {
        assert(workflow.jobs.deploy.env)
        delete workflow.jobs.deploy.env.AZURE_GITHUB_APP_ID
      },
    },
    {
      name: "deployment configuration that moves GitHub App identity into the generic map",
      mutate(workflow: Workflow) {
        const configuration = workflow.jobs.deploy.steps?.find(
          (step) => step.name === "Prepare non-secret deployment configuration",
        )
        assert(configuration?.run)
        const mutated = configuration.run.replace(
          "...(githubAppId ? { github_app_id: githubAppId } : {}),",
          "",
        )
        assert.notEqual(mutated, configuration.run)
        configuration.run = mutated
      },
    },
  ])("rejects an Azure deployment workflow with $name", ({ mutate }) => {
    const { directory, path, workflow } = deploymentFixture()
    mutate(workflow)
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })

  it.each([
    "postgres_sku: installationSettings.postgres_sku",
    "postgres_version: installationSettings.postgres_version",
    "backup_retention_days: installationSettings.backup_retention_days",
    "custom_hostname: customHostname",
    "certificate_id: certificateId",
  ])("rejects deployment configuration that omits %s", (field) => {
    const { directory, path, workflow } = deploymentFixture()
    const configuration = workflow.jobs.deploy.steps?.find(
      (step) => step.name === "Prepare non-secret deployment configuration",
    )
    assert(configuration?.run)
    const fieldIndex = configuration.run.lastIndexOf(field)
    assert.ok(fieldIndex >= 0)
    configuration.run =
      configuration.run.slice(0, fieldIndex) + configuration.run.slice(fieldIndex + field.length)
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })

  it("rejects an unpinned action in the Azure deployment workflow", () => {
    const { directory, path, workflow } = deploymentFixture()
    const checkout = workflow.jobs.deploy.steps?.find((step) =>
      step.uses?.startsWith("actions/checkout@"),
    )
    assert(checkout)
    checkout.uses = "actions/checkout@v7"
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })

  it.each([
    {
      name: "does not push the image",
      mutate(run: string) {
        return run.replace("--push", "--load")
      },
    },
    {
      name: "passes a mutable image tag to deployment",
      mutate(run: string) {
        return run.replace("printf 'reference=%s@%s\\n'", "printf 'reference=%s:%s\\n'")
      },
    },
  ])("rejects an Azure deployment workflow that $name", ({ mutate }) => {
    const { directory, path, workflow } = deploymentFixture()
    const build = workflow.jobs.deploy.steps?.find(
      (step) => step.name === "Build and publish the checked-out commit",
    )
    assert(build?.run)
    build.run = mutate(build.run)
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })

  it("accepts the read-only recorder and trusted publisher boundary", () => {
    expect(() => checkWorkflows(root)).not.toThrow()

    const hub = parse(readFileSync(join(root, ".github/workflows/hub-ci.yml"), "utf8")) as Workflow
    expect(hub.jobs["journey-evidence"].permissions).toEqual({ contents: "read" })

    const { workflow } = publisherFixture()
    expect(Object.keys(workflow.on ?? {})).toEqual(["workflow_run"])
    expect(workflow.on?.workflow_run).toMatchObject({
      workflows: ["Hub CI"],
      types: ["completed"],
    })
    expect(workflow.name).toBe("Journey evidence CI")
    expect(workflow.permissions).toEqual({})
    const preflight = Object.values(workflow.jobs).find(
      (job) => job.permissions?.actions === "read" && job.permissions?.statuses !== "write",
    )
    expect(preflight).toBeDefined()
    expect(preflight?.permissions?.actions).toBe("read")
    expect(
      Object.values(preflight?.permissions ?? {}).every((permission) => permission === "read"),
    ).toBe(true)

    const publisherJobs = Object.values(workflow.jobs).filter(
      (job) => job.permissions?.statuses === "write",
    )
    expect(publisherJobs).toHaveLength(1)
    const publisher = publisherJobs[0]
    expect(publisher?.permissions).toEqual({
      actions: "read",
      contents: "write",
      "pull-requests": "write",
      statuses: "write",
    })
    expect(publisher?.strategy).toBeUndefined()
    const artifactPublishSteps = publisher?.steps?.filter((step) =>
      step.run?.includes("hub/script/publish-flow-artifact/index.ts"),
    )
    expect(artifactPublishSteps).toHaveLength(1)
    expect(artifactPublishSteps?.[0]?.run).toContain('"$PR_NUMBERS"')
    const publisherConfiguration = [
      ...(publisher?.steps ?? []).flatMap((step) => [
        ...Object.values(step.env ?? {}),
        ...Object.values(step.with ?? {}).map(String),
        step.run ?? "",
      ]),
    ]
    expect(
      publisherConfiguration.some(
        (value) =>
          value === "Journey evidence CI" ||
          (value.includes("context") && value.includes("Journey evidence CI")),
      ),
    ).toBe(true)
    const checkoutSteps = Object.values(workflow.jobs).flatMap((job) =>
      (job.steps ?? []).filter((step) => step.uses?.startsWith("actions/checkout@")),
    )
    expect(checkoutSteps.length).toBeGreaterThan(0)
    expect(
      checkoutSteps.every(
        (step) =>
          step.with?.ref === "${{ github.event.repository.default_branch }}" &&
          step.with?.["persist-credentials"] === false,
      ),
    ).toBe(true)
    expect(
      Object.values(workflow.jobs)
        .flatMap((job) => job.steps ?? [])
        .every(
          (step) =>
            !step.run ||
            !/(?:node|npm|bash|sh)\s+\$RUNNER_TEMP\/journey-evidence-media(?:\/|\s)/.test(step.run),
        ),
    ).toBe(true)
    const actionReferences = Object.values(workflow.jobs).flatMap((job) =>
      (job.steps ?? []).flatMap((step) => (step.uses ? [step.uses] : [])),
    )
    expect(
      actionReferences.every(
        (reference) => reference.startsWith("./") || /@[a-f0-9]{40}(?:\s|$)/.test(reference),
      ),
    ).toBe(true)
    expect(publisher?.steps?.some((step) => step.run?.includes("sha256sum --check"))).toBe(true)
  })

  it("rejects widening the Hub CI journey recorder permissions", () => {
    const directory = fixture()
    const path = join(directory, ".github/workflows/hub-ci.yml")
    const workflow = parse(readFileSync(path, "utf8")) as Workflow
    workflow.jobs["journey-evidence"].permissions = { contents: "write" }
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow(/Journey evidence must be read-only/)
  })

  it.each([
    {
      name: "non-empty workflow-level permissions",
      mutate(workflow: TrustedWorkflow) {
        workflow.permissions = { contents: "read" }
      },
    },
    {
      name: "an additional workflow trigger",
      mutate(workflow: TrustedWorkflow) {
        workflow.on!.pull_request = null
      },
    },
    {
      name: "publisher permissions outside the narrow status scope",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher?.permissions)
        publisher.permissions.checks = "write"
      },
    },
    {
      name: "a later checkout targeting the PR head",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher?.steps)
        publisher.steps.push({
          uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
          with: { ref: "${{ github.event.workflow_run.head_sha }}" },
        })
      },
    },
    {
      name: "execution of downloaded artifact code",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher?.steps)
        publisher.steps.push({
          run: "node $RUNNER_TEMP/journey-evidence-media/upload.js",
        })
      },
    },
    {
      name: "cancellation of an in-flight per-PR publish",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher)
        publisher.concurrency = {
          ...publisher.concurrency,
          "cancel-in-progress": true,
        }
      },
    },
    {
      name: "a matrix that publishes once per PR",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher)
        publisher.strategy = { matrix: { pull_request: [12, 13] } }
      },
    },
    {
      name: "a display name that is not PR-visible",
      mutate(workflow: TrustedWorkflow) {
        workflow.name = "Hub evidence publisher"
      },
    },
    {
      name: "a different commit status context",
      mutate(workflow: TrustedWorkflow) {
        const publisher = Object.values(workflow.jobs).find(
          (job) => job.permissions?.statuses === "write",
        )
        assert(publisher?.steps)
        let changed = false
        for (const step of publisher.steps) {
          if (step.run?.includes("Journey evidence CI")) {
            step.run = step.run.replaceAll("Journey evidence CI", "Other status")
            changed = true
          }
          for (const [key, value] of Object.entries(step.env ?? {})) {
            if (value.includes("Journey evidence CI")) {
              step.env![key] = value.replaceAll("Journey evidence CI", "Other status")
              changed = true
            }
          }
          for (const [key, value] of Object.entries(step.with ?? {})) {
            if (typeof value === "string" && value.includes("Journey evidence CI")) {
              step.with![key] = value.replaceAll("Journey evidence CI", "Other status")
              changed = true
            }
          }
        }
        assert(changed, "Expected the publisher to configure its commit status context")
      },
    },
  ])("rejects a trusted publisher with $name", ({ mutate }) => {
    const { directory, path, workflow } = publisherFixture()
    mutate(workflow)
    writeFileSync(path, stringify(workflow))

    expect(() => checkWorkflows(directory)).toThrow()
  })
})

describe("documented prototype workflow", () => {
  it("publishes the dist before a dependent screenshot job using the same action revision", () => {
    const guide = readFileSync(join(root, "hub/docs/github-actions-builds.md"), "utf8")
    const examples = [...guide.matchAll(/^```yaml\r?\n([\s\S]*?)^```/gm)]
    expect(examples).toHaveLength(1)
    const workflow = parse(examples[0][1]) as Workflow & {
      permissions?: Record<string, string>
    }

    expect(workflow.on).toMatchObject({ push: { branches: ["**"] } })
    expect(workflow.permissions).toEqual({ contents: "read" })
    const { publish, screenshots } = workflow.jobs
    assert(publish?.steps && screenshots?.steps)
    expect(publish.needs).toBeUndefined()
    expect([screenshots.needs].flat()).toEqual(["publish"])
    const publishAction = publish.steps.find((step) =>
      step.uses?.startsWith("github/replica/actions/build/publish@"),
    )
    const revision = publishAction?.uses?.match(/@([a-f0-9]{40})$/)?.[1]
    expect(revision).toBeDefined()
    expect(
      screenshots.steps.some(
        (step) => step.uses === `github/replica/actions/build/screenshots@${revision}`,
      ),
    ).toBe(true)
    expect(publish.steps.some((step) => step.uses?.includes("/build/screenshots@"))).toBe(false)
    for (const job of [publish, screenshots]) {
      const checkout = job.steps?.find((step) => step.uses?.startsWith("actions/checkout@"))
      expect(checkout?.with?.["persist-credentials"]).toBe(false)
    }
  })
})
