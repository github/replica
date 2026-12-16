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
    /^hub\/vite-aliases\.ts$/,
    /^hub\/vite\.prototype-canvas\.config\.mjs$/,
    /^hub\/vitest\.config\.ts$/,
    /^hub\/test\/setup\.ts$/,
    /^hub\/tsconfig\.json$/,
    /^hub\/\.(npmrc|gitattributes|prettierrc\.json)$/,
  ]
  return { hub, canvas }
}

const journeys = [
  {
    id: "hub-local-sign-in",
    paths: [
      /^hub\/server\/domains\/(?:authentication|build-preview|local-development)\//,
      /^hub\/server\/routes\/(?:api\/workspace\/|build-preview\/)/,
      /^hub\/client\/application\/hub\/routes\/(?:sign-in|home|repositories|prototype)\//,
      /^hub\/client\/application\/hub\/(?:root\.tsx|routes\.ts)$/,
      /^hub\/client\/features\/(?:prototype-preview|repository-workspace)\//,
    ],
  },
  {
    id: "canvas-controls",
    paths: [
      /^\.github\/extensions\/replica-prototype\//,
      /^hub\/client\/(?:features|utils)\/prototype-(?:canvas|controls)\//,
      /^hub\/client\/components\/prototype-(?:canvas-toolbar|controls-[^/]+)\//,
      /^hub\/script\/canvas-browser-harness\//,
    ],
  },
] as const

const sharedJourneyInputs = [
  /^hub\/test\/flows\/(?![^/]+\.flow\.ts$)/,
  /^hub\/script\/(?:run-flows|stage-flow-evidence|convert-flow-video|read-flow-revision)\//,
  /^scripts\/detect-hub-ci-changes\//,
  /^\.github\/workflows\/hub-ci\.yml$/,
  /^hub\/(?:package(?:-lock)?\.json|vitest\.config\.ts)$/,
]

export function selectJourneys(paths: string[]) {
  const surfaces = surfacePaths()
  const gaps: Record<keyof typeof surfaces, string[]> = { hub: [], canvas: [] }
  const selected = new Set<string>()
  for (const path of paths) {
    if (!path || path.endsWith(".md") || /\.test\.[^.]+$/.test(path)) continue
    const affected = sharedJourneyInputs.some((input) => input.test(path))
      ? journeys
      : journeys.filter(
          ({ id, paths: inputs }) =>
            path === `hub/test/flows/${id}.flow.ts` || inputs.some((input) => input.test(path)),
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
    const { selected, gaps } = selectJourneys(paths)
    console.log(`journeys=${JSON.stringify(selected)}\njourney_gaps=${JSON.stringify(gaps)}`)
  }
}
