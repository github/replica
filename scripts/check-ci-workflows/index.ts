import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parse } from "yaml"

import { checkAiReviewWorkflows } from "./check-ai-review-workflows/index.ts"
import { checkReleaseWorkflow } from "./check-release-workflow/index.ts"
import type { Workflow } from "./types.ts"

const expression = (value: unknown) =>
  String(value ?? "")
    .trim()
    .replace(/^\$\{\{\s*|\s*\}\}$/g, "")
    .trim()
const suffix = "${{ matrix.node == 26 && ' (Node 26)' || '' }}"

function readStarterCatalog(root: string) {
  return readFileSync(resolve(root, "starters/catalog.tsv"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [id, directory] = line.split("\t")
      return { id, directory }
    })
}

function checkJourneyArtifactWorkflow(workflow: Workflow): void {
  assert.equal(workflow.name, "Journey evidence CI", "Publisher needs a PR-visible name")
  assert.deepEqual(workflow.on, {
    workflow_run: { workflows: ["Hub CI"], types: ["completed"] },
  })
  assert.deepEqual(workflow.permissions, {}, "Publisher workflow must deny permissions by default")
  assert.deepEqual(Object.keys(workflow.jobs).sort(), ["publish", "resolve"])

  const { resolve: preflight, publish } = workflow.jobs
  assert(preflight && publish, "Publisher needs separate preflight and write jobs")
  assert.equal(preflight.if, "github.event.workflow_run.event == 'pull_request'")
  assert.deepEqual(preflight.permissions, {
    actions: "read",
    contents: "read",
    "pull-requests": "read",
  })
  assert.equal(publish.needs, "resolve")
  assert.equal(publish.if, "needs.resolve.outputs.should_publish == 'true'")
  assert.deepEqual(publish.permissions, {
    actions: "read",
    contents: "write",
    "pull-requests": "write",
    statuses: "write",
  })
  assert.equal(publish.concurrency?.["cancel-in-progress"], false)
  assert(
    publish.concurrency?.group?.includes("head_sha"),
    "Serialize publication for a shared commit status context",
  )
  assert(!publish.strategy, "Share one commit status across pull requests with the same head")

  const jobs = [preflight, publish]
  let checkoutCount = 0
  for (const job of jobs) {
    const checkouts = (job.steps ?? []).filter((step) => step.uses?.startsWith("actions/checkout@"))
    checkoutCount += checkouts.length
    for (const checkout of checkouts) {
      assert(
        checkout.uses && /@[a-f0-9]{40}(?:\s|$)/.test(checkout.uses),
        "Publisher checkout must use a pinned action",
      )
      assert.equal(
        checkout.with?.ref,
        "${{ github.event.repository.default_branch }}",
        "Publisher must check out trusted default-branch code",
      )
      assert.equal(checkout.with?.["persist-credentials"], false)
    }
    for (const step of job.steps ?? []) {
      assert(
        !step.uses || step.uses.startsWith("./") || /@[a-f0-9]{40}(?:\s|$)/.test(step.uses),
        "Publisher actions must use immutable commit SHAs",
      )
    }
  }
  assert(checkoutCount >= jobs.length, "Each publisher job must check out trusted code")
  assert(
    preflight.steps?.some((step) => step.run === "node scripts/resolve-hub-flow-artifact/index.ts"),
    "Preflight must resolve the exact run's journey artifact and PRs",
  )

  const publishSteps = publish.steps ?? []
  const pending = publishSteps.find((step) => step.id === "mark-pr-publication")
  assert(pending?.run?.includes("state=pending"), "Publisher must set a pending PR status")
  const download = publishSteps.find((step) => step.uses?.startsWith("actions/download-artifact@"))
  assert(download, "Publisher must download the selected run artifact")
  assert.equal(download.with?.["artifact-ids"], "${{ env.ARTIFACT_ID }}")
  assert.equal(download.with?.["run-id"], "${{ env.RUN_ID }}")
  assert.equal(
    download.with?.["github-token"],
    "${{ secrets.GITHUB_TOKEN }}",
    "Cross-run artifact download must use the scoped workflow token",
  )
  assert.equal(
    download.with?.path,
    "${{ runner.temp }}/journey-evidence-media",
    "Keep untrusted evidence outside the checkout",
  )
  const install = publishSteps.find((step) =>
    step.run?.startsWith("gh extension install github/gh-pr-artifact --pin "),
  )
  assert(
    install?.run?.match(/gh extension install github\/gh-pr-artifact --pin v\d+\.\d+\.\d+\b/) &&
      install.run.match(/\b[a-f0-9]{64}\b/) &&
      install.run.includes("sha256sum --check"),
    "Publisher must install a tagged PR Artifact extension and verify its binary digest",
  )
  const publishStep = publishSteps.find((step) => step.id === "publish")
  assert(
    publishStep?.run?.includes("hub/script/publish-flow-artifact/index.ts") &&
      publishStep.run.includes('"$PR_NUMBERS"') &&
      publishStep.run.includes('"$RUNNER_TEMP/journey-evidence-media"') &&
      publishStep.run.includes('"$HEAD_SHA"'),
    "Publisher must validate and publish media using the selected PRs and exact head",
  )
  const finalStatus = publishSteps.find((step) => step.name === "Report PR publication status")
  assert.equal(finalStatus?.if, "always()")
  assert(
    finalStatus?.run?.includes('context="Journey evidence CI"') &&
      finalStatus.run.includes("state=failure") &&
      finalStatus.run.includes("state=success"),
    "Publisher must report the final result under its visible status context",
  )
  assert(
    !publishSteps.some((step) =>
      step.run?.match(/(?:node|npm|bash|sh)\s+\$RUNNER_TEMP\/journey-evidence-media(?:\/|\s)/),
    ),
    "Publisher must not execute downloaded evidence",
  )
}

export function checkWorkflows(root: string): void {
  const starters = readStarterCatalog(root)
  const workflow = (name: string): Workflow =>
    parse(readFileSync(resolve(root, `.github/workflows/${name}.yml`), "utf8")) as Workflow
  for (const [name, ids] of [
    [
      "hub-ci",
      [
        "changes",
        "journey-evidence",
        "check",
        "integration",
        "windows-extension",
        "windows-hub-setup",
      ],
    ],
    ["actions-ci", ["test", "publish", "screenshots"]],
    ["starter-ci", ["test", "windows-setup"]],
    ["learning-ci", ["test"]],
    ["review-ci", ["test"]],
    ["scripts-ci", ["check"]],
    ["format", ["check"]],
  ] as const) {
    const { jobs, on: triggers } = workflow(name)
    assert(triggers, `${name}: missing workflow triggers`)
    assert("pull_request" in triggers, `${name}: run on every pull request`)
    assert.equal(triggers.pull_request, null, `${name}: pull requests must not filter changes`)
    assert.deepEqual(triggers.push, { branches: ["main"] }, `${name}: run on every push to main`)
    assert.deepEqual(Object.keys(jobs).sort(), [...ids].sort(), `${name}: individual checks only`)
    for (const [id, job] of Object.entries(jobs)) {
      if (name === "hub-ci" && id === "journey-evidence") {
        assert.equal(job.needs, "changes", "Journey evidence must use Hub change detection")
        assert.equal(
          expression(job.if),
          "!cancelled() && github.event_name == 'pull_request'",
          "Journey evidence must run only on pull requests",
        )
      } else if (name === "hub-ci" && id !== "changes") {
        const output = ["check", "windows-hub-setup"].includes(id) ? "hub" : "canvas"
        assert.equal(job.needs, "changes", `${name}/${id}: depend only on change detection`)
        const gate = `needs.changes.result != 'success' || needs.changes.outputs.${output} == 'true'`
        assert.equal(
          expression(job.if),
          "!cancelled()",
          `${name}/${id}: keep matrix checks reporting under their required names`,
        )
        assert.equal(
          expression(job.env?.RUN_CHECKS),
          gate,
          `${name}/${id}: skip only unrelated changes and run if detection fails`,
        )
        for (const step of job.steps ?? []) {
          assert(
            step.if === "env.RUN_CHECKS == 'true'" ||
              step.if?.startsWith("env.RUN_CHECKS == 'true' && "),
            `${name}/${id}: gate every step on change detection`,
          )
        }
        const image = job.services?.postgres?.image
        assert(
          image === undefined || expression(image).startsWith(`(${gate}) && `),
          `${name}/${id}: start services only when checks run`,
        )
      } else {
        assert(!job.if, `${name}/${id}: checks must run unconditionally`)
      }
      if (name === "actions-ci" && id === "screenshots") {
        assert.equal(job.needs, "publish", `${name}/${id}: consume the publish job's artifact`)
      } else if (name !== "hub-ci" || id === "changes") {
        assert(!job.needs, `${name}/${id}: checks must run independently`)
      }
      assert(!job.uses && job.steps?.length, `${name}/${id}: run checks, not an aggregate gate`)
    }
  }
  for (const project of [
    "hub",
    ...starters.map(({ directory }) => directory),
    "actions/build",
    "packages/learning",
    "packages/review",
    "scripts",
  ]) {
    const manifest = JSON.parse(readFileSync(resolve(root, project, "package.json"), "utf8"))
    const lock = JSON.parse(readFileSync(resolve(root, project, "package-lock.json"), "utf8"))
    assert.equal(manifest.engines.node, "^24.15.0 || ^26.0.0", `${project}: supported Node majors`)
    assert.deepEqual(lock.packages[""].engines, manifest.engines, `${project}: locked engines`)
  }
  for (const [name, ids] of [
    ["hub-ci", ["check", "integration"]],
    ["actions-ci", ["test"]],
    ["starter-ci", ["test"]],
    ["learning-ci", ["test"]],
    ["review-ci", ["test"]],
  ] as const) {
    for (const id of ids) {
      const job = workflow(name).jobs[id]
      assert(job.strategy && job.steps, `${name}/${id}: missing Node checks`)
      assert.deepEqual(job.strategy.matrix.node, [24, 26], `${name}/${id}: Node matrix`)
      assert.equal(job.strategy["fail-fast"], false, `${name}/${id}: independent matrix results`)
      assert(job.name?.endsWith(suffix), `${name}/${id}: distinguish Node 26 check names`)
      const setup = job.steps.find((step) => step.uses?.startsWith("actions/setup-node@"))
      assert.equal(
        expression(setup?.with?.["node-version"]),
        "matrix.node",
        `${name}/${id}: execute the selected Node version`,
      )
      const installs =
        name === "starter-ci"
          ? readFileSync(resolve(root, "scripts/check-starter.sh"), "utf8")
              .split("\n")
              .filter((line) => line.trim().startsWith("npm ci"))
          : job.steps.flatMap((step) => (step.run?.startsWith("npm ci") ? [step.run] : []))
      assert(
        installs.length && installs.every((run) => run.split(/\s+/).includes("--engine-strict")),
        `${name}/${id}: enforce dependency engines`,
      )
    }
  }
  const starterCheck = workflow("starter-ci").jobs.test
  assert.deepEqual(
    starterCheck.strategy?.matrix.starter,
    starters,
    "starter-ci/test: starter matrix must match starters/catalog.tsv",
  )
  assert(
    starterCheck.steps?.some(
      (step) =>
        step.run ===
        'bash scripts/check-starter.sh "${{ matrix.starter.id }}" "$RUNNER_TEMP/prototype"',
    ),
    "starter-ci/test: run scripts/check-starter.sh for each catalog starter",
  )
  for (const command of [
    "npm ci --prefix actions/build --ignore-scripts --engine-strict",
    "npm ci --prefix scripts --ignore-scripts --engine-strict",
    "npx --prefix actions/build playwright install --with-deps chromium",
    "npm run test:starter-accessibility --prefix scripts",
    'node scripts/check-starter-accessibility/index.mjs "$RUNNER_TEMP/prototype" "${{ matrix.starter.directory }}/accessibility.json"',
  ]) {
    assert(
      starterCheck.steps?.some((step) => step.run === command && !step.if),
      `starter-ci/test: missing accessibility prerequisite or check: ${command}`,
    )
  }
  const hub = workflow("hub-ci").jobs
  const evidence = hub["journey-evidence"]
  assert.deepEqual(evidence.permissions, { contents: "read" }, "Journey evidence must be read-only")
  assert.equal(
    evidence.steps?.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.ref,
    "${{ github.event.pull_request.head.sha }}",
    "Journey evidence must record the exact pull request head",
  )
  assert(
    !Object.entries(hub).some(
      ([id, job]) =>
        id !== "journey-evidence" &&
        job.steps?.some((step) => step.run?.includes("npm run test:flows")),
    ),
    "Automatic Hub journey recording belongs only in the read-only evidence job",
  )
  assert.deepEqual(hub.changes.outputs, {
    hub: "${{ steps.changes.outputs.hub }}",
    canvas: "${{ steps.changes.outputs.canvas }}",
    journeys: "${{ steps.journeys.outputs.journeys }}",
    journey_gaps: "${{ steps.journeys.outputs.journey_gaps }}",
  })
  const changesCheckout = hub.changes.steps?.find((step) =>
    step.uses?.startsWith("actions/checkout@"),
  )
  assert.equal(changesCheckout?.with?.["fetch-depth"], 0, "Change detection needs the merge base")
  assert.equal(changesCheckout?.with?.["persist-credentials"], false)
  const detect = hub.changes.steps?.find((step) => step.id === "changes")
  assert.equal(detect?.["working-directory"], ".", "Detect repository-relative changes")
  assert.deepEqual(detect?.env, {
    EVENT_NAME: "${{ github.event_name }}",
    BASE_SHA: "${{ github.event.pull_request.base.sha }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
  })
  assert.equal(
    detect?.run?.trim(),
    [
      'if [ "$EVENT_NAME" = pull_request ]; then',
      '  node scripts/detect-hub-ci-changes/index.ts "$BASE_SHA" "$HEAD_SHA" >> "$GITHUB_OUTPUT"',
      "else",
      "  printf 'hub=true\\ncanvas=true\\n' >> \"$GITHUB_OUTPUT\"",
      "fi",
    ].join("\n"),
    "Change detection must compare the PR commits and run everything on pushes",
  )
  const journeys = hub.changes.steps?.find((step) => step.id === "journeys")
  assert.equal(
    journeys?.["continue-on-error"],
    true,
    "Journey selection must not fail the required check selector",
  )
  assert.deepEqual(hub.check.strategy?.matrix.command, [
    "lint",
    "typecheck",
    "test",
    "build",
    "storybook:build",
    "db:validate",
    "test:database",
  ])
  assert(hub.check.steps?.some((step) => step.run === "npm run ${{ matrix.command }}"))
  assert(
    hub.check.steps?.some(
      (step) =>
        step.run === "npm ci --prefix ../packages/learning --ignore-scripts --engine-strict",
    ),
    "Hub checks must install the learning runtime",
  )
  for (const command of [
    "controls:test",
    "extension:test",
    "canvas:e2e",
    "controls:assets:check",
    "extension:assets:check",
  ]) {
    assert(
      hub.integration.steps?.some((step) => step.run?.includes(`npm run ${command}`)),
      `Hub integration must run ${command}`,
    )
  }
  for (const [id, command] of [
    ["windows-extension", "extension:test:windows"],
    ["windows-hub-setup", "test:local:prepare"],
  ] as const) {
    assert.equal(hub[id]["runs-on"], "windows-latest", `${id} needs a native Windows runner`)
    assert(
      hub[id].steps?.some((step) => step.run === `npm run ${command}`),
      `${id} must run ${command}`,
    )
  }
  const actionJobs = workflow("actions-ci").jobs
  const publishSteps = actionJobs.publish.steps
  const screenshotSteps = actionJobs.screenshots.steps
  assert(publishSteps && screenshotSteps, "Missing build-action artifact jobs")
  const fixture = publishSteps.find((step) => step.uses === "./actions/build")
  const publish = publishSteps.find((step) => step.uses === "./actions/build/publish")
  const screenshots = screenshotSteps.find((step) => step.uses === "./actions/build/screenshots")
  assert(fixture && publish && screenshots, "Run publish and screenshots in separate jobs")
  assert.equal(fixture.with?.["build-only"], "true", "Build without uploading before publish")
  assert(
    !fixture.if && !publish.if && !screenshots.if,
    "Artifact smoke steps must run unconditionally",
  )
  for (const [id, job] of Object.entries(actionJobs)) {
    if (id !== "publish") {
      assert(
        !job.steps?.some((step) => step.uses === "./actions/build"),
        "Build the composite fixture only in the publish job",
      )
    }
    if (id !== "publish") {
      assert(
        !job.steps?.some((step) => step.uses === "./actions/build/publish"),
        "Upload the composite fixture only once, in the publish job",
      )
    }
    if (id !== "screenshots") {
      assert(
        !job.steps?.some((step) => step.uses === "./actions/build/screenshots"),
        "Capture screenshots only in the dependent screenshot job",
      )
    }
  }
  for (const steps of [publishSteps, screenshotSteps]) {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"))
    assert.equal(checkout?.with?.["persist-credentials"], false, "Disable checkout credentials")
  }
  const scripts = workflow("scripts-ci").jobs.check
  assert.deepEqual(scripts.strategy?.matrix.command, ["typecheck", "test", "check:workflows"])
  assert.equal(scripts.strategy?.["fail-fast"], false)
  assert(
    scripts.steps?.some(
      (step) => step.run === "npm ci --prefix scripts --ignore-scripts --engine-strict",
    ),
    "Scripts checks must install tooling",
  )
  assert(
    scripts.steps?.some((step) => step.run === "npm run ${{ matrix.command }} --prefix scripts"),
    "Scripts checks must run each tooling command",
  )
  const ageSteps = workflow("dependency-age").jobs.audit.steps
  assert(
    ageSteps?.some((step) => step.run === "node scripts/check-dependency-age/index.ts"),
    "Dependency age must run unconditionally",
  )
  assert(!workflow("dependency-age").jobs.audit.if, "Dependency age must run unconditionally")

  const deployment = workflow("hub-azure-deploy")
  assert.deepEqual(
    deployment.on,
    { workflow_dispatch: null },
    "Azure deployment must remain an explicit manual action",
  )
  assert.deepEqual(deployment.permissions, {
    contents: "read",
    "id-token": "write",
  })
  assert.deepEqual(deployment.concurrency, {
    group: "hub-azure-development",
    "cancel-in-progress": false,
  })
  assert.deepEqual(Object.keys(deployment.jobs), ["deploy"])
  const deploy = deployment.jobs.deploy
  assert.equal(deploy.environment, "hub-azure-development")
  assert.equal(
    deploy.env?.AZURE_RUNTIME_ENVIRONMENT_JSON,
    "${{ vars.AZURE_RUNTIME_ENVIRONMENT_JSON }}",
    "Deployment must read non-secret runtime settings from the protected Environment",
  )
  assert.equal(
    deploy.env?.AZURE_RUNTIME_SECRET_REFERENCES_JSON,
    "${{ vars.AZURE_RUNTIME_SECRET_REFERENCES_JSON }}",
    "Deployment must read secret references from the protected Environment",
  )
  assert.equal(
    deploy.env?.AZURE_INSTALLATION_SETTINGS_JSON,
    "${{ vars.AZURE_INSTALLATION_SETTINGS_JSON }}",
    "Deployment must read installation settings from the protected Environment",
  )
  for (const name of [
    "AZURE_HUB_APPLICATION_ORIGIN",
    "AZURE_GITHUB_APP_ID",
    "AZURE_GITHUB_CLIENT_ID",
    "AZURE_GITHUB_APP_INSTALLATION_ID",
    "AZURE_GITHUB_PROVIDER_REVISION",
  ]) {
    assert.equal(
      deploy.env?.[name],
      `\${{ vars.${name} }}`,
      `Deployment must read ${name} from the protected Environment`,
    )
  }
  assert(
    !JSON.stringify(deployment).includes("secrets."),
    "Deployment must not read GitHub secrets",
  )
  assert(
    deploy.steps?.every(
      (step) => !step.uses || step.uses.startsWith("./") || /@[a-f0-9]{40}$/.test(step.uses),
    ),
    "Deployment actions must use immutable commit SHAs",
  )
  assert(
    deploy.steps?.some(
      (step) =>
        step.uses?.startsWith("azure/login@") &&
        step.with?.["client-id"] === "${{ vars.AZURE_CLIENT_ID }}" &&
        step.with?.["tenant-id"] === "${{ vars.AZURE_TENANT_ID }}" &&
        step.with?.["subscription-id"] === "${{ vars.AZURE_SUBSCRIPTION_ID }}",
    ),
    "Deployment must authenticate to Azure with the protected environment's OIDC identity",
  )
  const image = deploy.steps?.find(
    (step) => step.name === "Build and publish the checked-out commit",
  )
  assert(
    image?.run?.includes("docker buildx build") &&
      image.run.includes("--metadata-file") &&
      image.run.includes("--push") &&
      image.run.includes("containerimage.digest") &&
      image.run.includes("reference=%s@%s"),
    "Deployment must publish the checked-out commit and return an immutable image digest",
  )
  const configuration = deploy.steps?.find(
    (step) => step.name === "Prepare non-secret deployment configuration",
  )
  assert(
    configuration?.run?.includes("deployment_storage_principal_id: required(") &&
      configuration.run.includes('"AZURE_DEPLOYMENT_STORAGE_PRINCIPAL_ID"') &&
      configuration.run.includes("hub_application_origin: hubOrigin") &&
      configuration.run.includes("github_app_id: githubAppId") &&
      configuration.run.includes("github_client_id: githubClientId") &&
      configuration.run.includes("github_app_installation_id: githubInstallationId") &&
      configuration.run.includes("github_provider_revision: Number(githubRevisionText)") &&
      configuration.run.includes('record("AZURE_RUNTIME_ENVIRONMENT_JSON", true)') &&
      configuration.run.includes('record("AZURE_RUNTIME_SECRET_REFERENCES_JSON", true)') &&
      configuration.run.includes('record("AZURE_INSTALLATION_SETTINGS_JSON", true)') &&
      configuration.run.includes("postgres_sku: installationSettings.postgres_sku") &&
      configuration.run.includes("postgres_version: installationSettings.postgres_version") &&
      configuration.run.includes(
        "backup_retention_days: installationSettings.backup_retention_days",
      ) &&
      configuration.run.includes(
        "    custom_hostname: customHostname,\n    certificate_id: certificateId,\n    runtime_environment_variables: environment,",
      ) &&
      configuration.run.includes("runtime_secret_references: references"),
    "Deployment must preserve the storage principal and separate public runtime settings from secret references",
  )
  const names = deploy.steps?.map((step) => step.name) ?? []
  const preview = deploy.steps?.find((step) => step.name === "Keep the private prototype service")
  assert(
    preview?.run?.includes("node infrastructure/azure/deploy-hub/private-preview/index.ts") &&
      preview.run.includes('--image "$HUB_IMAGE"') &&
      preview.env?.HUB_IMAGE === "${{ steps.image.outputs.reference }}" &&
      names.indexOf("Prepare non-secret deployment configuration") <
        names.indexOf("Keep the private prototype service") &&
      names.indexOf("Keep the private prototype service") <
        names.indexOf("Run the serialized maintenance-window release"),
    "Deployment must keep the private prototype service settings and image before the release",
  )
  const share = deploy.steps?.find((step) => step.name === "Keep public sharing")
  assert(
    share?.run?.includes("node infrastructure/azure/deploy-hub/public-share/index.ts") &&
      share.run.includes('--image "$HUB_IMAGE"') &&
      share.env?.HUB_IMAGE === "${{ steps.image.outputs.reference }}" &&
      names.indexOf("Keep the private prototype service") < names.indexOf("Keep public sharing") &&
      names.indexOf("Keep public sharing") <
        names.indexOf("Run the serialized maintenance-window release"),
    "Deployment must keep the public sharing settings and image before the release",
  )
  const release = deploy.steps?.find(
    (step) => step.name === "Run the serialized maintenance-window release",
  )
  assert(
    release?.run?.includes("node infrastructure/azure/deploy-hub/index.ts release") &&
      release.run.includes('--image "$HUB_IMAGE"') &&
      release.run.includes("--keep-live-prefix HUB_PRIVATE_PREVIEW_") &&
      release.run.includes("--keep-live-prefix HUB_PUBLIC_SHARE_") &&
      release.env?.HUB_IMAGE === "${{ steps.image.outputs.reference }}",
    "Deployment must use the serialized Hub release path and recheck the settings it kept",
  )

  checkJourneyArtifactWorkflow(workflow("hub-flow-artifacts"))
  checkAiReviewWorkflows(workflow("ai-review-request"), workflow("ai-review"))
  checkReleaseWorkflow(workflow("hub-release"))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkWorkflows(resolve(import.meta.dirname, "../.."))
  console.log("Independent CI checks and supported Node versions passed.")
}
