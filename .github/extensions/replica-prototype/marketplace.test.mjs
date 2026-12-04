import assert from "node:assert/strict"
import { readFile, realpath } from "node:fs/promises"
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
  assert.equal(manifest.version, "1.7.1")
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
