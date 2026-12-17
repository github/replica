import { generateKeyPairSync } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Prisma } from "./generated/prisma/client.ts"
import { createJobQueue } from "./integrations/bullmq/create-job-queue"
import { logger } from "./integrations/pino"
import { runApi } from "./run-api"
import { startServerProcesses } from "./start-server-processes"
import { parseRuntimeConfig } from "./utils/parse-runtime-config"
import { runJobWorker } from "./workers/run-job-worker"

vi.mock("./domains/artifacts/create-configured-artifact-storage", () => ({
  createConfiguredArtifactStorage: vi.fn(),
}))
vi.mock("./integrations/bullmq/create-job-queue", () => ({ createJobQueue: vi.fn() }))
vi.mock("./integrations/opentelemetry/start-telemetry", () => ({
  startTelemetry: vi.fn(() => ({ shutdown: vi.fn().mockResolvedValue(undefined) })),
}))
vi.mock("./integrations/pino", () => ({
  logger: { fatal: vi.fn(), warn: vi.fn() },
}))
vi.mock("./integrations/prisma/index.ts", () => {
  throw new Error("Authentication composition imported Prisma")
})
vi.mock("./run-api", () => ({ runApi: vi.fn().mockResolvedValue(undefined) }))
vi.mock("./routes/api/public-sharing/create-public-sharing-route-dependencies/index.ts", () => ({
  createPublicSharingRouteDependencies: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("./scripts/setup", () => ({ setup: vi.fn() }))
vi.mock("./start-server-processes", () => ({ startServerProcesses: vi.fn() }))
vi.mock("./utils/parse-runtime-config", () => ({ parseRuntimeConfig: vi.fn() }))
vi.mock("./workers/run-job-worker", () => ({ runJobWorker: vi.fn() }))

const apiConfiguration = {
  mode: "api" as const,
  port: 3001,
  host: "127.0.0.1",
  shutdownTimeoutMs: 100,
  hasArtifactStorage: false,
  databaseUrl: undefined,
  clientDirectory: undefined,
  onDemandConcurrency: 2,
  scheduledConcurrency: 1,
}

function configureSharedSettings() {
  vi.stubEnv("HUB_APPLICATION_ORIGIN", "https://hub.example.test")
  vi.stubEnv("HUB_AUTHENTICATION_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"))
  vi.stubEnv("HUB_BOOTSTRAP_SECRET", "bootstrap-secret-that-is-at-least-32-characters")
}

function configureGitHubApp() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  vi.stubEnv("GITHUB_CLIENT_ID", "github-client")
  vi.stubEnv("GITHUB_CLIENT_SECRET", "github-secret")
  vi.stubEnv("GITHUB_PROVIDER_REVISION", "1")
  vi.stubEnv("GITHUB_APP_ID", "123")
  vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "456")
  vi.stubEnv(
    "GITHUB_APP_PRIVATE_KEY_BASE64",
    Buffer.from(privateKey.export({ format: "pem", type: "pkcs1" })).toString("base64"),
  )
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", "webhook-secret-at-least-twenty-characters")
}

describe("server runtime", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.doUnmock("./routes/api/auth/create-authentication-route-dependencies/index.ts")
    vi.doUnmock("./routes/api/product/create-product-route-dependencies/index.ts")
    vi.doUnmock("./routes/api/settings/github/create-github-setup-route-dependencies/index.ts")
    vi.doUnmock("./routes/api/github/webhooks/create-github-webhook-route-dependencies/index.ts")
    vi.doUnmock("./domains/github-builds/enqueue-github-workflow-run-import/index.ts")
    vi.mocked(parseRuntimeConfig).mockReturnValue(apiConfiguration)
    vi.mocked(runApi).mockResolvedValue(undefined)
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`Unexpected process exit: ${code}`)
    })
  })

  it("starts without importing Prisma-backed authentication composition when auth is disabled", async () => {
    vi.stubEnv("HUB_APPLICATION_ORIGIN", "")

    await expect(import("./index.ts")).resolves.toBeDefined()

    expect(runApi).toHaveBeenCalledWith(
      expect.objectContaining({ authentication: undefined, product: undefined }),
    )
    expect(createJobQueue).not.toHaveBeenCalled()
  })

  it("reports bounded startup error codes without leaking messages or database metadata", async () => {
    const secret = "synthetic-startup-secret-do-not-log"
    const failure = Object.assign(new Error(`Could not connect with ${secret}`), {
      name: "PrismaClientKnownRequestError",
      code: "P2010",
      meta: { code: "42501", database_error: secret, query: `SELECT '${secret}'` },
      cause: new Error(secret),
    })
    vi.mocked(parseRuntimeConfig).mockImplementation(() => {
      throw failure
    })

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith(
      { errorType: "PrismaClientKnownRequestError", errorCode: "P2010", prismaCode: "42501" },
      "Hub failed; check runtime configuration, dependencies, telemetry, and shutdown time.",
    )
    expect(JSON.stringify(vi.mocked(logger.fatal).mock.calls)).not.toContain(secret)
  })

  it("reports TLS and nested Prisma adapter codes without leaking metadata", async () => {
    const secret = "synthetic-adapter-secret"
    const failure = Object.assign(new Error(secret), {
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
      meta: {
        driverAdapterError: { cause: { originalCode: "40001", message: secret } },
      },
    })
    vi.mocked(parseRuntimeConfig).mockImplementation(() => {
      throw failure
    })

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith(
      { errorType: "Error", errorCode: "ERR_TLS_CERT_ALTNAME_INVALID", prismaCode: "40001" },
      "Hub failed; check runtime configuration, dependencies, telemetry, and shutdown time.",
    )
    expect(JSON.stringify(vi.mocked(logger.fatal).mock.calls)).not.toContain(secret)
  })

  it("omits unbounded or unsafe diagnostic fields supplied by dependencies", async () => {
    const secret = "synthetic-diagnostic-secret"
    const failure = Object.assign(new Error(secret), {
      name: `Database error: ${secret}`,
      code: "A".repeat(65),
      meta: {
        code: `postgresql://user:${secret}@database.example.test`,
        driverAdapterError: { cause: { originalCode: secret } },
      },
    })
    vi.mocked(parseRuntimeConfig).mockImplementation(() => {
      throw failure
    })

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith(
      { errorType: "UnknownError" },
      "Hub failed; check runtime configuration, dependencies, telemetry, and shutdown time.",
    )
    expect(JSON.stringify(vi.mocked(logger.fatal).mock.calls)).not.toContain(secret)
  })

  it("refuses the on-demand runtime before starting a worker with an invalid preview writer", async () => {
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_ENABLED", "true")
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID", "not-a-repository-id")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      mode: "on-demand",
      databaseUrl: "postgresql://hub.example.test/replica",
    })

    await expect(import(".")).rejects.toThrow("Unexpected process exit: 1")

    expect(runJobWorker).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      expect.stringContaining("HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID"),
    )
  })

  it("refuses public sharing while Hub uses a generated hostname unless the override is set", async () => {
    const exportSettings = {
      HUB_APPLICATION_ORIGIN: "https://hub.blue-sky.eastus.azurecontainerapps.io",
      HUB_PUBLIC_SHARE_ENABLED: "true",
      HUB_PUBLIC_SHARE_ORIGIN: "https://share.example.net",
      HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares",
      HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    }
    for (const [key, value] of Object.entries(exportSettings)) vi.stubEnv(key, value)
    vi.mocked(parseRuntimeConfig).mockReturnValue({ ...apiConfiguration, hasArtifactStorage: true })

    await expect(import(".")).rejects.toThrow("Unexpected process exit: 1")
    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      expect.stringContaining("generated azurecontainerapps.io hostname"),
    )

    vi.resetModules()
    vi.mocked(logger.fatal).mockClear()
    vi.stubEnv("HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE", "true")
    // Startup then stops for the missing database, after accepting the sharing settings.
    await expect(import(".")).rejects.toThrow("Unexpected process exit: 1")
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE"),
    )
    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      expect.stringContaining("DATABASE_URL is required"),
    )
  })

  it("reports the invalid learning root that prevents startup", async () => {
    vi.stubEnv("REPLICA_LEARNING_ROOT", "public/learning")

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "REPLICA_LEARNING_ROOT must be a dedicated private directory outside the public web root.",
    )
  })

  it.each([
    ["provider", "GITHUB_CLIENT_ID"],
    ["shared", "HUB_BOOTSTRAP_SECRET"],
  ] as const)(
    "rejects partial authentication configuration when a %s setting is set without an application origin",
    async (_kind, key) => {
      vi.stubEnv(key, "configured")
      vi.mocked(parseRuntimeConfig).mockReturnValue({
        ...apiConfiguration,
        databaseUrl: "postgresql://hub.example.test/replica",
      })

      await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

      expect(runApi).not.toHaveBeenCalled()
      expect(logger.fatal).toHaveBeenCalledWith(
        expect.objectContaining({ errorType: expect.any(String) as string }),
        "HUB_APPLICATION_ORIGIN is required when authentication settings are configured.",
      )
    },
  )

  it("requires valid shared settings before serving the setup page", async () => {
    vi.stubEnv("HUB_APPLICATION_ORIGIN", "https://hub.example.test")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "HUB_APPLICATION_ORIGIN, HUB_AUTHENTICATION_ENCRYPTION_KEY, and HUB_BOOTSTRAP_SECRET must be valid before setup. See the authentication guide.",
    )
  })

  it("serves initial setup without a configured authentication provider", async () => {
    const disableAuthenticationProviders = vi.fn().mockResolvedValue(undefined)
    const githubSetup = { readStatus: vi.fn() }
    configureSharedSettings()
    vi.stubEnv("HUB_TRUSTED_PROXY_HOPS", undefined)
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })
    vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
      createAuthenticationRouteDependencies: vi.fn(),
      disableAuthenticationProviders,
    }))
    vi.doMock(
      "./routes/api/settings/github/create-github-setup-route-dependencies/index.ts",
      () => ({ createGitHubSetupRouteDependencies: vi.fn().mockReturnValue(githubSetup) }),
    )

    await expect(import("./index.ts")).resolves.toBeDefined()

    expect(disableAuthenticationProviders).toHaveBeenCalledOnce()
    expect(runApi).toHaveBeenCalledWith(
      expect.objectContaining({
        authentication: undefined,
        githubSetup,
        product: undefined,
        trustedProxyHops: 0,
      }),
    )
  })

  it("serves setup with invalid and missing GitHub settings instead of enabling sign-in", async () => {
    const disableAuthenticationProviders = vi.fn().mockResolvedValue(undefined)
    const githubSetup = { readStatus: vi.fn() }
    configureSharedSettings()
    vi.stubEnv("GITHUB_CLIENT_ID", "github-client")
    vi.stubEnv("GITHUB_CLIENT_SECRET", "github-secret")
    vi.stubEnv("GITHUB_PROVIDER_REVISION", "1")
    vi.stubEnv("GITHUB_APP_ID", "invalid")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })
    vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
      createAuthenticationRouteDependencies: vi.fn(),
      disableAuthenticationProviders,
    }))
    vi.doMock(
      "./routes/api/settings/github/create-github-setup-route-dependencies/index.ts",
      () => ({ createGitHubSetupRouteDependencies: vi.fn().mockReturnValue(githubSetup) }),
    )

    await expect(import("./index.ts")).resolves.toBeDefined()

    expect(disableAuthenticationProviders).toHaveBeenCalledOnce()
    expect(runApi).toHaveBeenCalledWith(
      expect.objectContaining({ authentication: undefined, githubSetup }),
    )
    expect(logger.warn).toHaveBeenCalledWith(
      {
        settings: [
          { key: "GITHUB_APP_ID", state: "invalid" },
          { key: "GITHUB_APP_PRIVATE_KEY_BASE64", state: "missing" },
          { key: "GITHUB_APP_INSTALLATION_ID", state: "missing" },
          { key: "GITHUB_WEBHOOK_SECRET", state: "missing" },
        ],
      },
      expect.stringContaining("GitHub sign-in is disabled"),
    )
  })

  it("fails before changing provider authority when complete GitHub settings are invalid", async () => {
    const disableAuthenticationProviders = vi.fn()
    configureSharedSettings()
    configureGitHubApp()
    vi.stubEnv("GITHUB_APP_ID", "invalid-app-id")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })
    vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
      createAuthenticationRouteDependencies: vi.fn(),
      disableAuthenticationProviders,
    }))

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(disableAuthenticationProviders).not.toHaveBeenCalled()
    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "GitHub App configuration is invalid. Check: GITHUB_APP_ID.",
    )
    expect(JSON.stringify(vi.mocked(logger.fatal).mock.calls)).not.toContain("invalid-app-id")
  })

  it("refuses local sign-in against a shared database before touching it", async () => {
    vi.stubEnv("HUB_LOCAL_SIGN_IN", "true")
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("DATABASE_URL", "postgresql://hub.example.test/replica")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "HUB_LOCAL_SIGN_IN requires NODE_ENV=development and a local development DATABASE_URL.",
    )
  })

  it("passes resolved local defaults to authentication composition", async () => {
    const administrators = {}
    const authentication = {
      administrators,
      currentSession: {},
      local: {
        administratorEnrollment: {},
        callback: {},
        signIn: {},
      },
      signOut: {},
    }
    const createAuthenticationRouteDependencies = vi
      .fn<(environment: NodeJS.ProcessEnv) => Promise<typeof authentication>>()
      .mockResolvedValue(authentication)
    const copilotConnection = { applicationOrigin: "http://127.0.0.1:5173" }
    const createCopilotConnectionRouteDependencies = vi.fn().mockResolvedValue(copilotConnection)
    const learnings = { applicationOrigin: "http://127.0.0.1:5173" }
    const createLearningsRouteDependencies = vi.fn().mockResolvedValue(learnings)
    const disableAuthenticationProviders = vi.fn()
    const product = {}
    const createProductRouteDependencies = vi.fn().mockReturnValue(product)
    vi.stubEnv("DATABASE_URL", "postgresql://replica:replica@127.0.0.1:5432/replica")
    vi.stubEnv("HOST", "127.0.0.1")
    vi.stubEnv("HUB_APPLICATION_ORIGIN", "")
    vi.stubEnv("HUB_AUTHENTICATION_ENCRYPTION_KEY", "")
    vi.stubEnv("HUB_BOOTSTRAP_SECRET", "")
    vi.stubEnv("HUB_LOCAL_SIGN_IN", "true")
    vi.stubEnv("HUB_TRUSTED_PROXY_HOPS", undefined)
    vi.stubEnv("NODE_ENV", "development")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://replica:replica@127.0.0.1:5432/replica",
    })
    vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
      createAuthenticationRouteDependencies,
      disableAuthenticationProviders,
    }))
    vi.doMock("./routes/api/product/create-product-route-dependencies/index.ts", () => ({
      createProductRouteDependencies,
    }))
    vi.doMock(
      "./routes/api/copilot-connection/create-copilot-connection-route-dependencies/index.ts",
      () => ({ createCopilotConnectionRouteDependencies }),
    )
    vi.doMock("./routes/api/learnings/create-learnings-route-dependencies/index.ts", () => ({
      createLearningsRouteDependencies,
    }))

    await expect(import("./index.ts")).resolves.toBeDefined()

    expect(createAuthenticationRouteDependencies).toHaveBeenCalledOnce()
    const environment = createAuthenticationRouteDependencies.mock.calls[0]![0]
    expect(environment).toMatchObject({
      HUB_APPLICATION_ORIGIN: "http://127.0.0.1:5173",
      HUB_LOCAL_SIGN_IN: "true",
      NODE_ENV: "development",
    })
    expect(Buffer.from(environment.HUB_AUTHENTICATION_ENCRYPTION_KEY!, "base64")).toHaveLength(32)
    expect(Buffer.from(environment.HUB_BOOTSTRAP_SECRET!, "base64url")).toHaveLength(32)
    expect(runApi).toHaveBeenCalledWith(expect.objectContaining({ githubSetup: undefined }))
    expect(createCopilotConnectionRouteDependencies).toHaveBeenCalledWith(
      environment,
      logger,
      administrators,
    )
    expect(createLearningsRouteDependencies).toHaveBeenCalledWith(
      environment,
      authentication.currentSession,
      logger,
      { scopeGitHubMembers: false },
    )
    expect(runApi).toHaveBeenCalledWith(
      expect.objectContaining({
        authentication,
        copilotConnection,
        learnings,
        product,
        trustedProxyHops: 0,
      }),
    )
  })

  it("requires a database when authentication is configured", async () => {
    vi.stubEnv("HUB_APPLICATION_ORIGIN", "https://hub.example.test")
    vi.stubEnv("GITHUB_CLIENT_ID", "github-client")

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "DATABASE_URL is required when authentication settings are configured.",
    )
  })

  it.each([
    { provider: "GitHub", mode: "api", hops: undefined, label: "omitted" },
    { provider: "Entra", mode: "combined", hops: "0", label: "zero" },
  ] as const)(
    "rejects HTTPS authentication before creating $provider providers in $mode mode with $label proxy hops",
    async ({ provider, mode, hops }) => {
      const createAuthenticationRouteDependencies = vi
        .fn()
        .mockRejectedValue(new Error("Unexpected provider creation"))
      const disableAuthenticationProviders = vi.fn()
      configureSharedSettings()
      if (provider === "GitHub") {
        configureGitHubApp()
      } else {
        vi.stubEnv("ENTRA_OIDC_CLIENT_AUTHENTICATION", "client-secret")
        vi.stubEnv("ENTRA_OIDC_CLIENT_ID", "00000000-0000-4000-8000-000000000001")
        vi.stubEnv("ENTRA_OIDC_CLIENT_SECRET", "synthetic-client-secret")
        vi.stubEnv(
          "ENTRA_OIDC_ISSUER",
          "https://login.microsoftonline.com/00000000-0000-4000-8000-000000000002/v2.0",
        )
        vi.stubEnv("ENTRA_OIDC_PROVIDER_REVISION", "1")
      }
      vi.stubEnv("HUB_TRUSTED_PROXY_HOPS", hops)
      vi.mocked(parseRuntimeConfig).mockReturnValue({
        ...apiConfiguration,
        mode,
        databaseUrl: "postgresql://hub.example.test/replica",
      })
      vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
        createAuthenticationRouteDependencies,
        disableAuthenticationProviders,
      }))

      await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

      expect(createAuthenticationRouteDependencies).not.toHaveBeenCalled()
      expect(disableAuthenticationProviders).not.toHaveBeenCalled()
      expect(logger.fatal).toHaveBeenCalledWith(
        expect.objectContaining({ errorType: expect.any(String) as string }),
        expect.stringContaining("HUB_TRUSTED_PROXY_HOPS"),
      )
      expect(runApi).not.toHaveBeenCalled()
      expect(startServerProcesses).not.toHaveBeenCalled()
    },
  )

  it("starts the scheduled worker without HTTPS authentication proxy hops", async () => {
    configureSharedSettings()
    configureGitHubApp()
    vi.stubEnv("HUB_TRUSTED_PROXY_HOPS", "0")
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      mode: "scheduled",
      databaseUrl: "postgresql://hub.example.test/replica",
    })

    await expect(import("./index.ts")).resolves.toBeDefined()

    expect(runJobWorker).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "scheduled" }),
    )
    expect(runApi).not.toHaveBeenCalled()
  })

  it.each(["api", "combined"] as const)(
    "disables durable providers without registering authentication routes in a database-backed %s runtime",
    async (mode) => {
      const createAuthenticationRouteDependencies = vi.fn()
      const disableAuthenticationProviders = vi.fn().mockResolvedValue(undefined)
      vi.mocked(parseRuntimeConfig).mockReturnValue({
        ...apiConfiguration,
        mode,
        databaseUrl: "postgresql://hub.example.test/replica",
      })
      vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
        createAuthenticationRouteDependencies,
        disableAuthenticationProviders,
      }))

      await expect(import("./index.ts")).resolves.toBeDefined()

      expect(disableAuthenticationProviders).toHaveBeenCalledOnce()
      expect(createAuthenticationRouteDependencies).not.toHaveBeenCalled()
      const runner = mode === "api" ? runApi : startServerProcesses
      expect(runner).toHaveBeenCalledWith(
        expect.objectContaining({ authentication: undefined, product: undefined }),
      )
    },
  )

  it("reports that setup is required when authentication tables are missing", async () => {
    const disableAuthenticationProviders = vi.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'The table "public.authentication_providers" does not exist in the current database.',
        {
          code: "P2021",
          clientVersion: "test",
          meta: { table: "public.authentication_providers" },
        },
      ),
    )
    vi.mocked(parseRuntimeConfig).mockReturnValue({
      ...apiConfiguration,
      databaseUrl: "postgresql://hub.example.test/replica",
    })
    vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
      createAuthenticationRouteDependencies: vi.fn(),
      disableAuthenticationProviders,
    }))

    await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")

    expect(disableAuthenticationProviders).toHaveBeenCalledOnce()
    expect(runApi).not.toHaveBeenCalled()
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: expect.any(String) as string }),
      "Hub database setup is required before API startup. Run npm run setup.",
    )
  })

  it.each(["unused", "completed", "failed"] as const)(
    "loads authenticated routes and owns the lazy webhook queue through an %s runtime",
    async (outcome) => {
      const createAuthenticationRouteDependencies = vi.fn()
      const createCopilotConnectionRouteDependencies = vi.fn()
      const createLearningsRouteDependencies = vi.fn()
      const disableAuthenticationProviders = vi.fn()
      const product = { listRepositories: vi.fn(), findRepositoryIndex: vi.fn() }
      const createProductRouteDependencies = vi.fn().mockReturnValue(product)
      const administrators = {}
      const authentication = {
        administrators,
        currentSession: {},
        github: {
          signIn: {},
          administratorEnrollment: {},
          callback: {},
        },
        signOut: {},
      }
      const queue = { close: vi.fn().mockResolvedValue(undefined) }
      vi.mocked(createJobQueue).mockReturnValue(queue as never)
      const enqueueGitHubWorkflowRunImport = vi.fn().mockResolvedValue(undefined)
      const createGitHubWebhookRouteDependencies = vi.fn().mockReturnValue({})
      vi.doMock("./domains/github-builds/enqueue-github-workflow-run-import/index.ts", () => ({
        enqueueGitHubWorkflowRunImport,
      }))
      vi.mocked(runApi).mockImplementation(async () => {
        expect(createJobQueue).not.toHaveBeenCalled()
        if (outcome !== "unused") {
          const input = createGitHubWebhookRouteDependencies.mock.calls[0]![0] as {
            enqueueWorkflowRunImport: (
              job: { githubRepositoryId: number; runId: number },
              deliveryId: string,
            ) => Promise<unknown>
          }
          await input.enqueueWorkflowRunImport({ githubRepositoryId: 1001, runId: 55 }, "first")
          await input.enqueueWorkflowRunImport({ githubRepositoryId: 1001, runId: 56 }, "second")
          expect(queue.close).not.toHaveBeenCalled()
        }
        if (outcome === "failed") throw new Error("Synthetic runtime failure")
      })
      configureSharedSettings()
      configureGitHubApp()
      vi.stubEnv("HUB_TRUSTED_PROXY_HOPS", "1")
      const copilotConnection = {
        applicationOrigin: "https://hub.example.test",
      }
      const learnings = {
        applicationOrigin: "https://hub.example.test",
      }
      vi.mocked(parseRuntimeConfig).mockReturnValue({
        ...apiConfiguration,
        databaseUrl: "postgresql://hub.example.test/replica",
      })
      createAuthenticationRouteDependencies.mockResolvedValue(authentication)
      createCopilotConnectionRouteDependencies.mockResolvedValue(copilotConnection)
      createLearningsRouteDependencies.mockResolvedValue(learnings)
      vi.doMock("./routes/api/auth/create-authentication-route-dependencies/index.ts", () => ({
        createAuthenticationRouteDependencies,
        disableAuthenticationProviders,
      }))
      vi.doMock("./routes/api/product/create-product-route-dependencies/index.ts", () => ({
        createProductRouteDependencies,
      }))
      const githubSetup = { readStatus: vi.fn() }
      vi.doMock(
        "./routes/api/settings/github/create-github-setup-route-dependencies/index.ts",
        () => ({
          createGitHubSetupRouteDependencies: vi.fn().mockReturnValue(githubSetup),
        }),
      )
      vi.doMock(
        "./routes/api/github/webhooks/create-github-webhook-route-dependencies/index.ts",
        () => ({
          createGitHubWebhookRouteDependencies,
        }),
      )
      vi.doMock(
        "./routes/api/copilot-connection/create-copilot-connection-route-dependencies/index.ts",
        () => ({ createCopilotConnectionRouteDependencies }),
      )
      vi.doMock("./routes/api/learnings/create-learnings-route-dependencies/index.ts", () => ({
        createLearningsRouteDependencies,
      }))

      if (outcome === "failed") {
        await expect(import("./index.ts")).rejects.toThrow("Unexpected process exit: 1")
      } else {
        await expect(import("./index.ts")).resolves.toBeDefined()
      }

      expect(createJobQueue).toHaveBeenCalledTimes(outcome === "unused" ? 0 : 1)
      expect(queue.close).toHaveBeenCalledTimes(outcome === "unused" ? 0 : 1)
      if (outcome !== "unused") {
        expect(enqueueGitHubWorkflowRunImport.mock.calls).toEqual([
          [queue, { githubRepositoryId: 1001, runId: 55 }, "first"],
          [queue, { githubRepositoryId: 1001, runId: 56 }, "second"],
        ])
      }

      expect(createAuthenticationRouteDependencies).toHaveBeenCalledWith(
        process.env,
        globalThis.fetch,
        logger,
      )
      expect(createProductRouteDependencies).toHaveBeenCalledOnce()
      expect(createCopilotConnectionRouteDependencies).toHaveBeenCalledWith(
        process.env,
        logger,
        administrators,
      )
      expect(createLearningsRouteDependencies).toHaveBeenCalledWith(
        process.env,
        authentication.currentSession,
        logger,
        { scopeGitHubMembers: true },
      )
      expect(disableAuthenticationProviders).not.toHaveBeenCalled()
      expect(runApi).toHaveBeenCalledWith(
        expect.objectContaining({
          authentication,
          copilotConnection,
          githubSetup,
          learnings,
          product,
          trustedProxyHops: 1,
        }),
      )
    },
  )
})
