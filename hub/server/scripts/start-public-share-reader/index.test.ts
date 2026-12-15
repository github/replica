import { readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const hubRoot = fileURLToPath(new URL("../../../", import.meta.url))
const entry = resolve(hubRoot, "server/scripts/start-public-share-reader/index.ts")
const allowedDirectories = [
  "server/domains/public-share-export/",
  "server/routes/public-share-reader/",
  "server/integrations/azure-blob/create-public-share-object-reader/",
  "server/integrations/filesystem/create-public-share-object-reader/",
  "server/integrations/express/send-public-share-page/",
  "server/scripts/start-public-share-reader/",
  // A dependency-free utility, shared so exported start pages match Hub's rule exactly.
  "server/utils/normalize-start-page/",
  "server/utils/private-preview-address/",
  // A dependency-free utility, shared so the reader revalidates like Hub's preview routes.
  "server/utils/matches-if-none-match/",
  // A dependency-free utility, shared so shared prototypes run under the private reader's policy.
  "server/utils/prototype-content-policy/",
]
const allowedPackages = new Set(["express", "zod", "@azure/identity", "@azure/storage-blob"])
const importPattern = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g

// Follows static and dynamic imports from the start script without running it.
function readImportGraph() {
  const modules = new Set<string>()
  const packages = new Set<string>()
  const pending = [entry]
  while (pending.length) {
    const file = pending.pop()!
    if (modules.has(file)) continue
    modules.add(file)
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(importPattern)) {
      if (!specifier!.startsWith(".")) {
        packages.add(specifier!)
        continue
      }
      const target = resolve(dirname(file), specifier!)
      pending.push(target.endsWith(".ts") ? target : resolve(target, "index.ts"))
    }
  }
  return {
    modules: [...modules].map((file) => relative(hubRoot, file)),
    packages: [...packages],
  }
}

describe("start-public-share-reader", () => {
  it("reaches only public share modules, the start-page rule, Node built-ins and allowed packages", () => {
    const { modules, packages } = readImportGraph()

    expect(modules).toEqual(
      expect.arrayContaining([
        "server/routes/public-share-reader/index.ts",
        "server/integrations/azure-blob/create-public-share-object-reader/index.ts",
      ]),
    )
    expect(
      modules.filter(
        (module) =>
          module.endsWith(".test.ts") ||
          !allowedDirectories.some((directory) => module.startsWith(directory)),
      ),
    ).toEqual([])
    expect(
      packages.filter((name) => !name.startsWith("node:") && !allowedPackages.has(name)),
    ).toEqual([])
  })
})
