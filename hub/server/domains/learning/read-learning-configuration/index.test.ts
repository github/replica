import { randomUUID } from "node:crypto"
import { mkdir, rm, symlink } from "node:fs/promises"
import { resolve } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"

import { readLearningConfiguration } from "."

describe("readLearningConfiguration()", () => {
  it("provides no credential provider by default", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    const configuration = await readLearningConfiguration({}, applicationRoot)

    expect(configuration.copilotCredentialProvider).toMatchObject({
      key: "unconfigured",
      configurationDigest: null,
    })
    expect(configuration.automaticRuns).toBe(false)
    await expect(configuration.copilotCredentialProvider.getCredential()).resolves.toBeNull()
  })

  it("enables automatic runs only through the explicit boolean setting", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration({ REPLICA_LEARNING_AUTOMATIC_RUNS: "true" }, applicationRoot),
    ).resolves.toMatchObject({ automaticRuns: true })
    await expect(
      readLearningConfiguration({ REPLICA_LEARNING_AUTOMATIC_RUNS: "sometimes" }, applicationRoot),
    ).rejects.toThrow("REPLICA_LEARNING_AUTOMATIC_RUNS must be true or false.")
  })

  it("defaults deployment-wide review-comment consent to false", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(readLearningConfiguration({}, applicationRoot)).resolves.toMatchObject({
      reviewCommentConsent: false,
    })
  })

  it("rejects an invalid deployment-wide review-comment consent value", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        { REPLICA_LEARNING_REVIEW_COMMENT_CONSENT: "sometimes" },
        applicationRoot,
      ),
    ).rejects.toThrow("REPLICA_LEARNING_REVIEW_COMMENT_CONSENT must be true or false.")
  })

  it("rejects an environment token without explicit local authentication mode", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration({ REPLICA_COPILOT_TOKEN: "credential" }, applicationRoot),
    ).rejects.toThrow(
      "REPLICA_COPILOT_AUTHENTICATION=environment-token is required when REPLICA_COPILOT_TOKEN is set.",
    )
  })

  it("rejects a learning root under the configured client directory", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    const clientDirectory = resolve(applicationRoot, "client-build")
    await mkdir(clientDirectory, { recursive: true })
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        {
          CLIENT_DIRECTORY: clientDirectory,
          REPLICA_LEARNING_ROOT: resolve(clientDirectory, "learning"),
        },
        applicationRoot,
      ),
    ).rejects.toThrow(
      "REPLICA_LEARNING_ROOT must be a dedicated private directory outside the public web root.",
    )
  })

  it("follows a client-directory symbolic link without rejecting an unrelated learning root", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    const clientTarget = resolve(applicationRoot, "client-build")
    const clientLink = resolve(applicationRoot, "current-client")
    await mkdir(clientTarget, { recursive: true })
    await symlink(clientTarget, clientLink)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        {
          CLIENT_DIRECTORY: clientLink,
          REPLICA_LEARNING_ROOT: resolve(applicationRoot, "private-learning"),
        },
        applicationRoot,
      ),
    ).resolves.toMatchObject({ root: resolve(applicationRoot, "private-learning") })
  })

  it("rejects a learning root under the target of a client-directory symbolic link", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    const clientTarget = resolve(applicationRoot, "client-build")
    const clientLink = resolve(applicationRoot, "current-client")
    await mkdir(clientTarget, { recursive: true })
    await symlink(clientTarget, clientLink)
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        {
          CLIENT_DIRECTORY: clientLink,
          REPLICA_LEARNING_ROOT: resolve(clientTarget, "learning"),
        },
        applicationRoot,
      ),
    ).rejects.toThrow(
      "REPLICA_LEARNING_ROOT must be a dedicated private directory outside the public web root.",
    )
  })

  it("rejects a learning root under the public web root", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    await mkdir(resolve(applicationRoot, "public"), { recursive: true })
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        { REPLICA_LEARNING_ROOT: resolve(applicationRoot, "public", "learning") },
        applicationRoot,
      ),
    ).rejects.toThrow(
      "REPLICA_LEARNING_ROOT must be a dedicated private directory outside the public web root.",
    )
  })

  it("rejects a learning root reached through a symbolic link", async () => {
    const applicationRoot = resolve(`server/domains/learning/.root-test-${randomUUID()}`)
    const privateRoot = resolve(applicationRoot, "private")
    await mkdir(privateRoot, { recursive: true })
    await symlink(privateRoot, resolve(applicationRoot, "learning-link"))
    onTestFinished(() => rm(applicationRoot, { force: true, recursive: true }))

    await expect(
      readLearningConfiguration(
        { REPLICA_LEARNING_ROOT: resolve(applicationRoot, "learning-link", "state") },
        applicationRoot,
      ),
    ).rejects.toThrow(
      "REPLICA_LEARNING_ROOT must be a dedicated private directory outside the public web root.",
    )
  })
})
