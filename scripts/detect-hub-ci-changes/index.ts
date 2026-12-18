import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

function surfacePaths() {
  const shared = [
    /^\.github\/workflows\/hub-ci\.yml$/,
    /^\.github\/extensions\/replica-prototype\//,
    /^packages\/learning\//,
    /^starters\/shared\/scripts\/register-preview-server\.mts$/,
    /^scripts\/detect-hub-ci-changes\//,
    /^\.gitattributes$/,
  ]
  const hub = [
    ...shared,
    /^hub\//,
    /^eslint\.config\.mjs$/,
    /^actions\/build\//,
    /^starters\//,
    /^scripts\/(create-prototype-repo|starter-catalog)\.sh$/,
  ]
  const canvas = [
    ...shared,
    /^\.github\/plugin\//,
    /^actions\/build\/package[^/]*\.json$/,
    /^hub\/(client|script|public)\//,
    /^starters\/shared\/\.agents\/skills\/prototype-controls\/references\/sets\.md$/,
    /^starters\/shared\/\.agents\/skills\/review-hub-feedback\//,
    /^hub\/\.storybook\/preview-fixtures\/build-controls\//,
    /^hub\/server\/assets\/hosted-(preview|review)-bridge\.ts$/,
    /^hub\/package[^/]*\.json$/,
    /^hub\/font-license-plugin\.ts$/,
    /^hub\/vite-aliases\.ts$/,
    /^hub\/vite\.prototype-canvas\.config\.mjs$/,
    /^hub\/vitest\.config\.ts$/,
    /^hub\/test\/setup\.ts$/,
    /^hub\/tsconfig\.json$/,
    /^hub\/\.(npmrc|gitattributes|prettierrc\.json)$/,
  ]
  return { hub, canvas }
}

const sharedJourneyInputs = [
  /^hub\/test\/flows\/(?![^/]+(?:\.flow\.ts|\.coverage\.json)$)/,
  /^hub\/script\/(?:run-flows|stage-flow-evidence|convert-flow-video|read-flow-revision)\//,
  /^scripts\/detect-hub-ci-changes\//,
  /^\.github\/workflows\/hub-ci\.yml$/,
  /^hub\/(?:package(?:-lock)?\.json|vitest\.config\.ts)$/,
]

type JourneyCoverage = {
  id: string
  paths: string[]
}

function readJourneys(head: string, cwd: string): JourneyCoverage[] {
  const files = execFileSync(
    "git",
    ["ls-tree", "-rz", "--name-only", head, "--", "hub/test/flows"],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split("\0")
    .filter((path) => path.endsWith(".coverage.json"))

  const journeys = files
    .map((file) => {
      const id = file.slice("hub/test/flows/".length, -".coverage.json".length)
      const flow = `hub/test/flows/${id}.flow.ts`
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
        throw new Error(`Invalid journey coverage filename: ${file}`)
      }

      const source = execFileSync("git", ["show", `${head}:${file}`], {
        cwd,
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
      })
      let metadata: unknown
      try {
        metadata = JSON.parse(source)
      } catch (error) {
        throw new Error(`Invalid JSON in journey coverage file ${file}.`, { cause: error })
      }

      if (
        typeof metadata !== "object" ||
        metadata === null ||
        !("id" in metadata) ||
        metadata.id !== id ||
        !("paths" in metadata) ||
        !Array.isArray(metadata.paths) ||
        metadata.paths.length === 0 ||
        !metadata.paths.every(
          (path) =>
            typeof path === "string" &&
            path.length > 0 &&
            path === path.trim() &&
            !path.startsWith("/") &&
            !path.includes("\\") &&
            !path.split("/").includes(".."),
        )
      ) {
        throw new Error(`Invalid journey coverage metadata in ${file}.`)
      }

      if (new Set(metadata.paths).size !== metadata.paths.length) {
        throw new Error(`Duplicate paths in journey coverage file ${file}.`)
      }

      try {
        execFileSync("git", ["cat-file", "-e", `${head}:${flow}`], {
          cwd,
          stdio: "ignore",
        })
      } catch {
        throw new Error(`Journey coverage file ${file} has no matching flow ${flow}.`)
      }

      return { id, paths: metadata.paths }
    })
    .sort((left, right) => left.id.localeCompare(right.id))

  const ids = journeys.map(({ id }) => id)
  if (new Set(ids).size !== ids.length) {
    throw new Error("Duplicate journey IDs in flow coverage metadata.")
  }
  return journeys
}

function pathMatchesCoverage(path: string, coverage: string) {
  return coverage.endsWith("/") ? path.startsWith(coverage) : path === coverage
}

export function selectJourneys(paths: string[], head: string, cwd = process.cwd()) {
  const journeys = readJourneys(head, cwd)
  const surfaces = surfacePaths()
  const gaps: Record<keyof typeof surfaces, string[]> = { hub: [], canvas: [] }
  const selected = new Set<string>()
  for (const path of paths) {
    if (!path || path.endsWith(".md") || /\.test\.[^.]+$/.test(path)) continue
    const shared = sharedJourneyInputs.some((input) => input.test(path))
    const affected = shared
      ? journeys
      : journeys.filter(
          ({ id, paths: inputs }) =>
            path === `hub/test/flows/${id}.flow.ts` ||
            path === `hub/test/flows/${id}.coverage.json` ||
            inputs.some((input) => pathMatchesCoverage(path, input)),
        )
    for (const { id } of affected) selected.add(id)
    if (affected.length) continue
    for (const surface of ["hub", "canvas"] as const) {
      if (surfaces[surface].some((input) => input.test(path))) gaps[surface].push(path)
    }
  }
  return { selected: journeys.filter(({ id }) => selected.has(id)).map(({ id }) => id), gaps }
}

function changedPaths(base: string, head: string, cwd: string) {
  return execFileSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).split("\0")
}

function classifyPaths(paths: string[]) {
  const { hub, canvas } = surfacePaths()
  return {
    hub: paths.some((path) => hub.some((pattern) => pattern.test(path))),
    canvas: paths.some((path) => canvas.some((pattern) => pattern.test(path))),
  }
}

export function detectHubCiChanges(base: string, head: string, cwd = process.cwd()) {
  return classifyPaths(changedPaths(base, head, cwd))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [base, head, mode] = process.argv.slice(2)
  if (!base || !head) throw new Error("Provide the pull request base and head commit SHAs.")
  const paths = changedPaths(base, head, process.cwd())
  const { hub, canvas } = classifyPaths(paths)
  console.log(`hub=${hub}\ncanvas=${canvas}`)
  if (mode === "--include-journeys") {
    const { selected, gaps } = selectJourneys(paths, head)
    console.log(`journeys=${JSON.stringify(selected)}\njourney_gaps=${JSON.stringify(gaps)}`)
  }
}
