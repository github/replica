import assert from "node:assert/strict"
import { readFile, readdir, realpath } from "node:fs/promises"
import { it } from "node:test"

it("resolves the marketplace's relative source to the shipped plugin", async () => {
  const root = new URL("../../../", import.meta.url)
  const catalog = JSON.parse(await readFile(new URL(".github/plugin/marketplace.json", root)))
  assert.equal(catalog.name, "replica")
  assert.equal(catalog.plugins.length, 1)
  const plugin = catalog.plugins[0]
  assert.equal(plugin.name, "replica-prototype")
  assert.equal(plugin.source, "./.github/extensions/replica-prototype")
  assert.equal(
    await realpath(new URL(plugin.source, root)),
    await realpath(new URL(".", import.meta.url)),
  )
  const manifest = JSON.parse(await readFile(new URL(`${plugin.source}/plugin.json`, root)))
  assert.equal(manifest.name, plugin.name)
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  const logo = manifest.extensions?.["com.github.copilot"]?.logo
  assert.ok(typeof logo === "string" && logo.length > 0, "Copilot needs a packaged logo path.")
  const pluginDirectory = new URL(`${plugin.source}/`, root)
  const logoFile = new URL(logo, pluginDirectory)
  assert.ok(logoFile.href.startsWith(pluginDirectory.href), "The logo stays inside the plugin.")
  assert.match(await readFile(logoFile, "utf8"), /^<svg(?:\s|>)/)
  for (const name of ["replica-publish-prototype", "replica-pick-and-polish"]) {
    const skill = (
      await readFile(new URL(`${plugin.source}/skills/${name}/SKILL.md`, root), "utf8")
    ).replaceAll("\r\n", "\n")
    assert.ok(skill.startsWith(`---\nname: ${name}\n`))
    const frontmatterEnd = skill.indexOf("\n---\n", 4)
    assert.notEqual(frontmatterEnd, -1)
    assert.match(skill.slice(0, frontmatterEnd), /\ndescription:\s+\S/)
    if (name === "replica-pick-and-polish")
      assert.doesNotMatch(
        skill.slice(0, frontmatterEnd),
        /\ndisable-model-invocation:\s*true\b/i,
        "Pick & polish remains discoverable by the model.",
      )
    assert.ok(skill.slice(frontmatterEnd + 5).trim(), "The shipped skill has executable guidance.")
  }
})

it("ships the canonical feedback review skill and all references byte-for-byte", async () => {
  const source = new URL(
    "../../../starters/shared/.agents/skills/review-hub-feedback/",
    import.meta.url,
  )
  const packaged = new URL("./skills/review-hub-feedback/", import.meta.url)
  async function files(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true })
    const nested = await Promise.all(
      entries.map(async (entry) => {
        const relative = `${prefix}${entry.name}`
        return entry.isDirectory()
          ? files(new URL(`${entry.name}/`, directory), `${relative}/`)
          : [relative]
      }),
    )
    return nested.flat().sort()
  }
  const expected = await files(source)
  assert.ok(expected.includes("SKILL.md"))
  assert.ok(expected.some((file) => file.startsWith("references/")))
  assert.deepEqual(await files(packaged), expected)
  for (const file of expected)
    assert.deepEqual(
      await readFile(new URL(file, packaged)),
      await readFile(new URL(file, source)),
      `The packaged ${file} matches the canonical source.`,
    )
})
