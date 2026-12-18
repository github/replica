import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

export function detectHubCiChanges(base: string, head: string, cwd = process.cwd()) {
  const paths = execFileSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).split("\0")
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
  return {
    hub: paths.some((path) => hub.some((pattern) => pattern.test(path))),
    canvas: paths.some((path) => canvas.some((pattern) => pattern.test(path))),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [base, head] = process.argv.slice(2)
  if (!base || !head) throw new Error("Provide the pull request base and head commit SHAs.")
  const changes = detectHubCiChanges(base, head)
  console.log(`hub=${changes.hub}\ncanvas=${changes.canvas}`)
}
