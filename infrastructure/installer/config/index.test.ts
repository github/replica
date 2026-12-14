import { randomUUID } from "node:crypto"
import {
  chmod,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import type { DeploymentConfig } from "../types.ts"
import { loadConfig, parseConfig, saveConfig } from "./index.ts"

function configuration(): DeploymentConfig {
  return {
    version: 1,
    cloud: "azure",
    name: "replica-hub",
    owner: "platform-team",
    azure: {
      subscriptionId: "11111111-2222-4333-8444-555555555555",
      tenantId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      location: "eastus",
      resourceGroup: "replica-hub",
    },
  }
}

const directories: string[] = []

async function configDirectory() {
  const directory = path.resolve(`.installer-config-test-${randomUUID()}`)
  directories.push(directory)
  await mkdir(directory, { mode: 0o700 })
  return directory
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe("deployment configuration", () => {
  it("accepts reusable Azure configuration with or without an HTTPS npm proxy", () => {
    const config = configuration()
    expect(parseConfig(config)).toEqual(config)

    config.npmRegistry = "https://packages.example.com/npm/"
    expect(parseConfig(config)).toEqual(config)
  })

  it.each(["version", "cloud", "name", "owner", "azure"] as const)(
    "rejects a configuration without %s",
    (field) => {
      const config: Record<string, unknown> = { ...configuration() }
      delete config[field]
      expect(() => parseConfig(config)).toThrow()
    },
  )

  it.each(["subscriptionId", "tenantId", "location", "resourceGroup"] as const)(
    "requires an explicit Azure %s",
    (field) => {
      const config = configuration()
      const azure: Record<string, unknown> = { ...config.azure }
      delete azure[field]
      expect(() => parseConfig({ ...config, azure })).toThrow()
    },
  )

  it.each([
    null,
    [],
    "configuration",
    { ...configuration(), version: 2 },
    { ...configuration(), cloud: "aws" },
  ])("rejects unsupported configuration shape, version, or cloud: %j", (config) => {
    expect(() => parseConfig(config)).toThrow()
  })

  it.each(["subscriptionId", "tenantId"] as const)("rejects an invalid %s", (field) => {
    const config = configuration()
    config.azure[field] = "not-a-uuid"
    expect(() => parseConfig(config)).toThrow()
  })

  it("normalizes Azure UUIDs to lowercase before saving or reloading configuration", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const expected = configuration()
    expected.azure.subscriptionId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff"
    const mixed = {
      ...expected,
      azure: {
        ...expected.azure,
        subscriptionId: expected.azure.subscriptionId.toUpperCase(),
        tenantId: expected.azure.tenantId.toUpperCase(),
      },
    }

    expect(parseConfig(mixed)).toEqual(expected)
    await saveConfig(filename, mixed)

    expect(JSON.parse(await readFile(filename, "utf8"))).toEqual(expected)
    expect(await loadConfig(filename)).toEqual(expected)
  })

  it.each(["subscriptionId", "tenantId"] as const)(
    "rejects trailing UUID whitespace in %s rather than accepting a different target representation",
    (field) => {
      const config = configuration()
      config.azure[field] += "\n"
      expect(() => parseConfig(config)).toThrow()
    },
  )

  it("normalizes legacy version 1 state access configuration without retaining the retired field", () => {
    const config = configuration()
    const legacy = { ...config, azure: { ...config.azure, stateAllowedIp: "192.0.2.0/24" } }

    expect(parseConfig(legacy)).toEqual(config)
  })

  it.each(["name", "owner"] as const)("rejects an empty %s", (field) => {
    const config = configuration()
    config[field] = ""
    expect(() => parseConfig(config)).toThrow()
  })

  it.each([
    "../other",
    "hub/other",
    "--help",
    "-hub",
    "hub name",
    "hub;echo",
    "hub",
    "a".repeat(21),
    "Hub-name",
    "1hub",
    "hub-",
    "hub--name",
  ])("rejects unsafe installation name %j", (name) => {
    expect(() => parseConfig({ ...configuration(), name })).toThrow()
  })

  it.each(["h123", "a".repeat(20), "hub-name1"])(
    "accepts installation name boundary %j",
    (name) => {
      expect(parseConfig({ ...configuration(), name }).name).toBe(name)
    },
  )

  it.each(["password", "token", "extra"])(
    "rejects unknown top-level field %s instead of persisting it",
    (field) => {
      expect(() =>
        parseConfig({ ...configuration(), [field]: "synthetic-private-value" }),
      ).toThrow()
    },
  )

  it.each(["clientSecret", "extra"])("rejects unknown Azure field %s", (field) => {
    const config = configuration()
    expect(() =>
      parseConfig({ ...config, azure: { ...config.azure, [field]: "synthetic-private-value" } }),
    ).toThrow()
  })

  it.each([
    "http://packages.example.com/npm/",
    "https://user:password@packages.example.com/npm/",
    "https://user@packages.example.com/npm/",
    "https://packages.example.com/npm/?token=synthetic-private-value",
    "https://packages.example.com/npm/#synthetic-private-value",
    "not-a-url",
  ])("rejects an unsafe npm proxy URL %j", (npmRegistry) => {
    expect(() => parseConfig({ ...configuration(), npmRegistry })).toThrow()
  })

  it("accepts private preview settings with a reader hostname and publishing", () => {
    const config = {
      ...configuration(),
      privatePreview: {
        reader: "on",
        inline: true,
        hostname: "preview.replica.coreai.design",
        publishing: true,
        writerRepositoryIds: ["123", "456"],
      },
    }
    expect(parseConfig(config)).toEqual(config)
  })

  it.each([
    [["123"], true],
    [[], false],
  ])(
    "reads a configuration saved before the publishing setting from its repository list: %j",
    (writerRepositoryIds, publishing) => {
      const privatePreview = { reader: "off", inline: false, writerRepositoryIds }
      expect(parseConfig({ ...configuration(), privatePreview }).privatePreview).toEqual({
        ...privatePreview,
        publishing,
      })
    },
  )

  it.each([
    ["the largest signed 64-bit repository ID", "9223372036854775807", true],
    ["one past it", "9223372036854775808", false],
  ])("checks %s against Hub's repository ID limit", (_, id, accepted) => {
    const config = {
      ...configuration(),
      privatePreview: { reader: "off", inline: false, writerRepositoryIds: [id] },
    }
    if (accepted) expect(parseConfig(config).privatePreview?.writerRepositoryIds).toEqual([id])
    else expect(() => parseConfig(config)).toThrow(/private preview/)
  })

  it.each([
    [
      "inline playback while the reader is off",
      { reader: "off", inline: true, writerRepositoryIds: [] },
    ],
    [
      "writer repositories when the reader is removed",
      { reader: "removed", inline: false, writerRepositoryIds: ["123"] },
    ],
    [
      "publishing when the reader is removed",
      { reader: "removed", inline: false, publishing: true, writerRepositoryIds: [] },
    ],
    [
      "starting repositories while publishing is off",
      { reader: "off", inline: false, publishing: false, writerRepositoryIds: ["123"] },
    ],
    [
      "an uppercase hostname",
      { reader: "on", inline: false, hostname: "Preview.example.com", writerRepositoryIds: [] },
    ],
    [
      "a hostname with a scheme",
      {
        reader: "on",
        inline: false,
        hostname: "https://preview.example.com",
        writerRepositoryIds: [],
      },
    ],
    [
      "a repository name instead of an ID",
      { reader: "off", inline: false, writerRepositoryIds: ["org/repo"] },
    ],
    [
      "a duplicate repository ID",
      { reader: "off", inline: false, writerRepositoryIds: ["123", "123"] },
    ],
    ["an unknown reader mode", { reader: "disabled", inline: false, writerRepositoryIds: [] }],
    [
      "an unknown field",
      { reader: "off", inline: false, writerRepositoryIds: [], stage: "expand" },
    ],
  ])("rejects private preview settings with %s", (_, privatePreview) => {
    expect(() => parseConfig({ ...configuration(), privatePreview })).toThrow(/private preview/)
  })

  it("saves and reloads a public sharing choice so non-interactive updates keep it", async () => {
    const file = path.join(await configDirectory(), "installation.json")
    const config = {
      ...configuration(),
      publicShare: {
        reader: "on" as const,
        hostname: "share.example.net",
        allowSharedSite: true as const,
      },
    }

    await saveConfig(file, config, { exclusive: true })

    expect(await loadConfig(file)).toEqual(config)
  })

  it.each([
    [
      "a hostname under azurecontainerapps.io",
      { reader: "on", hostname: "share.eastus2.azurecontainerapps.io" },
    ],
    ["the azurecontainerapps.io apex", { reader: "on", hostname: "azurecontainerapps.io" }],
    ["a hostname with a scheme", { reader: "on", hostname: "https://share.example.net" }],
    ["a hostname when the reader is removed", { reader: "removed", hostname: "share.example.net" }],
    ["a shared-site override other than true", { reader: "on", allowSharedSite: false }],
    ["an unknown reader mode", { reader: "disabled" }],
    ["an unknown field", { reader: "on", origin: "https://share.example.net" }],
  ])("rejects public sharing settings with %s", (_, publicShare) => {
    expect(() => parseConfig({ ...configuration(), publicShare })).toThrow(/public sharing/)
  })

  it("saves and reloads only the non-secret configuration with private file permissions", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const config = configuration()
    config.npmRegistry = "https://packages.example.com/npm/"

    await saveConfig(filename, config)

    expect(JSON.parse(await readFile(filename, "utf8"))).toEqual(config)
    expect(await loadConfig(filename)).toEqual(config)
    expect((await stat(filename)).mode & 0o777).toBe(0o600)
    expect(await readdir(directory)).toEqual(["config.json"])
  })

  it("loads and privately rewrites a legacy config without restoring the retired state IP", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const config = configuration()
    await writeFile(
      filename,
      JSON.stringify({ ...config, azure: { ...config.azure, stateAllowedIp: "192.0.2.1" } }),
      { mode: 0o600 },
    )

    const loaded = await loadConfig(filename)
    await saveConfig(filename, loaded)

    expect(loaded).toEqual(config)
    expect(JSON.parse(await readFile(filename, "utf8"))).toEqual(config)
    expect((await stat(filename)).mode & 0o777).toBe(0o600)
  })

  it("atomically replaces a configuration while existing readers retain the prior contents", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const previous = JSON.stringify(configuration())
    await writeFile(filename, previous, { mode: 0o600 })
    const existingReader = await open(filename, "r")
    const replacement = { ...configuration(), owner: "new-team" }

    try {
      await saveConfig(filename, replacement)

      expect(await existingReader.readFile("utf8")).toBe(previous)
      expect(await loadConfig(filename)).toEqual(replacement)
      expect((await stat(filename)).mode & 0o777).toBe(0o600)
      expect(await readdir(directory)).toEqual(["config.json"])
    } finally {
      await existingReader.close()
    }
  })

  it("preserves the prior file byte for byte when replacement validation fails", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const previous = `${JSON.stringify(configuration(), null, 2)}\n`
    await writeFile(filename, previous, { mode: 0o600 })
    const invalid = { ...configuration(), token: "synthetic-private-value" }

    await expect(saveConfig(filename, invalid)).rejects.toThrow()

    expect(await readFile(filename, "utf8")).toBe(previous)
    expect((await stat(filename)).mode & 0o777).toBe(0o600)
    expect(await readdir(directory)).toEqual(["config.json"])
  })

  it("fails explicitly rather than returning defaults for invalid JSON", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    await writeFile(filename, '{"version":', { mode: 0o600 })

    await expect(loadConfig(filename)).rejects.toThrow()
  })

  it("validates loaded JSON instead of trusting a hand-edited config file", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    await writeFile(
      filename,
      JSON.stringify({ ...configuration(), password: "synthetic-private-value" }),
      { mode: 0o600 },
    )

    await expect(loadConfig(filename)).rejects.toThrow()
  })

  it("does not create a missing configuration directory while loading", async () => {
    const directory = await configDirectory()
    const missing = path.join(directory, "not-created")

    await expect(loadConfig(path.join(missing, "config.json"))).rejects.toMatchObject({
      code: "ENOENT",
    })

    expect(await readdir(directory)).toEqual([])
  })

  it.each(["shared directory", "shared file", "symlink", "hard link"] as const)(
    "refuses a %s without repairing permissions or changing contents",
    async (kind) => {
      const directory = await configDirectory()
      const filename = path.join(directory, "config.json")
      const original = path.join(directory, "original.json")
      const contents = JSON.stringify(configuration())
      await writeFile(original, contents, { mode: 0o600 })
      if (kind === "symlink") await symlink(original, filename)
      else if (kind === "hard link") await link(original, filename)
      else {
        await writeFile(filename, contents, { mode: 0o600 })
        if (kind === "shared file") await chmod(filename, 0o644)
        else await chmod(directory, 0o755)
      }

      await expect(loadConfig(filename)).rejects.toThrow()

      expect(await readFile(original, "utf8")).toBe(contents)
      expect(await readFile(filename, "utf8")).toBe(contents)
      expect((await stat(directory)).mode & 0o777).toBe(kind === "shared directory" ? 0o755 : 0o700)
      if (kind === "shared file") expect((await stat(filename)).mode & 0o777).toBe(0o644)
    },
  )

  it("allows exactly one exclusive first save and preserves that winner on later collision", async () => {
    const directory = await configDirectory()
    const filename = path.join(directory, "config.json")
    const contenders = [configuration(), { ...configuration(), owner: "another-team" }]

    const results = await Promise.allSettled(
      contenders.map((config) => saveConfig(filename, config, { exclusive: true })),
    )

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
    const winner = contenders[results.findIndex((result) => result.status === "fulfilled")]
    expect(await loadConfig(filename)).toEqual(winner)
    const previous = await readFile(filename, "utf8")
    await expect(saveConfig(filename, configuration(), { exclusive: true })).rejects.toThrow()
    expect(await readFile(filename, "utf8")).toBe(previous)
    expect(await readdir(directory)).toEqual(["config.json"])
    expect((await stat(filename)).mode & 0o777).toBe(0o600)
  })
})
