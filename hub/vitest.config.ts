import { availableParallelism } from "node:os"
import react from "@vitejs/plugin-react"
import { configDefaults, defineConfig } from "vitest/config"

import { viteAliases } from "./vite-aliases.ts"

const nodeTests = [
  ".storybook/analyze-usage/index.test.ts",
  ".storybook/main.test.ts",
  "script/annotate-screenshot/index.test.ts",
  "script/route-screenshot-callout/index.test.ts",
  "client/utils/create-byte-limited-string-schema/index.test.ts",
  "client/utils/create-preview-prototype-prompt/index.test.ts",
  "client/utils/create-prototype-submission/index.test.ts",
  "client/utils/get-area-anchor-geometry/index.test.ts",
  "client/utils/get-mention-logins/index.test.ts",
  "client/utils/get-preview-frame-url/index.test.ts",
  "client/utils/get-review-thread-participants/index.test.ts",
  "client/utils/group-review-comments-into-threads/index.test.ts",
  "client/utils/is-within-hover-corridor/index.test.ts",
  "client/utils/read-rate-limit-error/index.test.ts",
  "client/utils/review-thread-matches-filters/index.test.ts",
  "client/application/prototype-canvas/tests/is-hub-status-request/index.test.ts",
  "client/application/prototype-canvas/tests/sharing-fixture/index.test.ts",
  "client/components/prototype-controls-fields/numeric-input-width/index.test.ts",
  "client/components/prototype-controls-panel/panel-width/index.test.ts",
  "client/utils/present-prototype-state/index.test.ts",
  "client/utils/prototype-canvas-request/index.test.ts",
  "client/utils/resolve-prototype-publication/index.test.ts",
  "client/utils/resolve-prototype-share-readiness/index.test.ts",
]

const databaseSetupFile = "./test/database/setup.ts"
const databaseSetup = {
  globalSetup: ["./test/database/global-setup/index.ts"],
  hookTimeout: 30_000,
}

const standardProjects = [
  {
    name: "node",
    environment: "node",
    include: [
      ...nodeTests,
      "server/**/*.test.{ts,tsx}",
      "test/**/*.test.{ts,tsx}",
      "script/*flow*/**/*.test.ts",
      "script/read-video-upload-limit/**/*.test.ts",
    ],
    exclude: [],
    setupFiles: [],
  },
  {
    name: "browser",
    environment: "jsdom",
    include: ["client/**/*.test.{ts,tsx}", ".storybook/**/*.test.{ts,tsx}"],
    exclude: nodeTests,
    setupFiles: ["./client/test/setup.ts"],
  },
].flatMap(({ name, ...environment }) =>
  [false, true].map((database) => ({
    extends: true as const,
    test: {
      ...environment,
      name: database ? `${name}-database` : name,
      include: environment.include.map((pattern) =>
        database ? pattern.replace(".test.", ".db.test.") : pattern,
      ),
      exclude: [
        ...configDefaults.exclude,
        ...environment.exclude.map((pattern) =>
          database ? pattern.replace(".test.", ".db.test.") : pattern,
        ),
        ...(database ? [] : ["**/*.db.test.{ts,tsx}"]),
      ],
      setupFiles: [...environment.setupFiles, ...(database ? [databaseSetupFile] : [])],
      ...(database ? databaseSetup : {}),
    },
  })),
)

export default defineConfig({
  plugins: [react()],
  resolve: { alias: viteAliases, dedupe: ["react", "react-dom"] },
  test: {
    clearMocks: true,
    css: true,
    globals: true,
    pool: "forks",
    fileParallelism: true,
    maxWorkers: Math.max(1, availableParallelism() - 1),
    maxConcurrency: 1,
    mockReset: true,
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    setupFiles: ["./test/setup.ts"],
    server: { deps: { inline: [/@primer\//] } },
    projects: [
      ...standardProjects,
      {
        extends: true,
        test: {
          name: "flows",
          environment: "node",
          include: ["test/flows/**/*.flow.ts"],
          exclude: configDefaults.exclude,
          setupFiles: [databaseSetupFile],
          ...databaseSetup,
          fileParallelism: false,
          maxWorkers: 1,
          testTimeout: 120_000,
          hookTimeout: 120_000,
          retry: 0,
        },
      },
      {
        extends: true,
        test: {
          name: "local-smoke",
          environment: "node",
          include: ["test/local-smoke/index.smoke.ts"],
          exclude: configDefaults.exclude,
          setupFiles: [databaseSetupFile],
          ...databaseSetup,
        },
      },
      {
        extends: true,
        test: {
          name: "canvas-e2e",
          environment: "node",
          include: ["script/**/*.e2e.mjs"],
          exclude: configDefaults.exclude,
          fileParallelism: false,
          testTimeout: 60_000,
          expect: { poll: { timeout: 10_000 } },
        },
      },
    ],
  },
})
