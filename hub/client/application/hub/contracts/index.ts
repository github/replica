import { z } from "zod"

import { normalizeStartPage } from "@utils/normalize-start-page"

const identifier = z.number().int().positive()
const httpUrl = z.url({ protocol: /^https?$/ })
const timestamp = z.iso.datetime({ offset: true })
const buildStateSchema = z.enum(["failed", "queued", "running", "successful", "superseded"])

export const recordIdentifierSchema = z
  .string()
  .regex(/^(?:[1-9]\d*|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i)

export const userSchema = z.object({
  id: z.string().min(1),
  login: z.string().min(1),
  name: z.string().nullable(),
  avatarUrl: httpUrl.nullable(),
  provider: z.string().min(1).optional(),
})

export const repositorySchema = z.object({
  id: recordIdentifierSchema,
  nameWithOwner: z.string().min(1),
  defaultBranch: z.string().min(1),
  capabilities: z
    .object({
      reviewPrototypes: z.boolean(),
      manageSharing: z.boolean(),
      managePrototypeListings: z.boolean().optional(),
      administerRepository: z.boolean().optional(),
      repositoryPermissionUnavailable: z.boolean().optional(),
      browseTemplates: z.boolean().optional(),
      local: z.boolean().optional(),
      manageAnalytics: z.boolean().optional(),
    })
    .optional(),
})

export const buildSchema = z.object({
  number: identifier,
  repositoryId: recordIdentifierSchema,
  prototypeId: recordIdentifierSchema,
  state: buildStateSchema,
  commitSha: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i)
    .nullable(),
  commitAuthorProvider: z.string().min(1).nullable().optional(),
  commitAuthorIssuer: z.string().min(1).nullable().optional(),
  commitAuthorProviderUserId: z.string().min(1).nullable().optional(),
  commitAuthorLogin: z.string().nullable(),
  commitAuthorName: z.string().nullable().optional(),
  commitAuthorAvatarUrl: httpUrl.nullable().optional(),
  createdAt: timestamp,
  startedAt: timestamp.nullable(),
  finishedAt: timestamp.nullable(),
  previewUrl: httpUrl.nullable(),
  privatePreviewUrl: httpUrl.optional(),
  inlinePreviewUrl: z
    .string()
    .regex(/^\/api\/private-preview\/inline\/[0-9]+\/[0-9]+\/[0-9a-f-]{36}$/)
    .optional(),
  privatePreviewBuildId: z.uuid().optional(),
  desktopScreenshotUrl: httpUrl.nullable(),
  narrowScreenshotUrl: httpUrl.nullable(),
  desktopDarkScreenshotUrl: httpUrl.optional(),
  narrowDarkScreenshotUrl: httpUrl.optional(),
  failureSummary: z.string().nullable(),
})

export const prototypeSchema = z.object({
  id: recordIdentifierSchema,
  repositoryId: recordIdentifierSchema,
  name: z.string().min(1),
  branchName: z.string().min(1),
  description: z.string().nullable(),
  startPage: z.string().nullable().optional(),
  startPageImported: z.boolean().optional(),
  authorLogin: z.string().min(1).nullable(),
  authorName: z.string().nullable().optional(),
  authorProvider: z.string().min(1).nullable().optional(),
  canEdit: z.boolean(),
  canManageShareLinks: z.boolean().optional(),
  latestBuild: z.object({ number: identifier, state: buildStateSchema }).nullable().optional(),
  builds: z.array(buildSchema),
})

export const paginationSchema = z.object({
  page: identifier,
  pageSize: identifier,
  totalCount: z.number().int().nonnegative(),
  pageCount: identifier,
})

export const workspaceCapabilitiesSchema = z.object({
  createPrototypes: z.boolean(),
  reviewPrototypes: z.boolean(),
  manageSharing: z.boolean(),
  administerHub: z.boolean(),
})

export const workspaceResponseSchema = z.object({
  viewer: userSchema,
  repositories: z.array(repositorySchema),
  repositoryPermissionsAvailable: z.literal(true).optional(),
  reviewInboxAvailable: z.boolean().optional(),
  inboxHasUnread: z.boolean().optional(),
  publicSharingSettingsAvailable: z.boolean().optional(),
  capabilities: workspaceCapabilitiesSchema.optional(),
  welcomeHidden: z.boolean().optional(),
  ensembleAvailable: z.literal(true).optional(),
})

export const repositoryResponseSchema = z.object({
  repository: repositorySchema,
  prototypes: z.array(
    prototypeSchema.extend({
      authorId: z.string().nullable().optional(),
      authorLogin: z.string().min(1).nullable(),
      reviewBuild: z
        .object({
          number: identifier,
          desktopScreenshotUrl: httpUrl.nullable(),
          desktopDarkScreenshotUrl: httpUrl.optional(),
        })
        .nullish(),
    }),
  ),
  pagination: paginationSchema,
  authors: z.array(userSchema),
})

export const prototypeResponseSchema = z.object({
  repository: repositorySchema,
  prototype: prototypeSchema,
  selectedBuild: buildSchema.nullable(),
  controlsIdentity: z.string().min(1).max(128).optional(),
  showPrototypeInfo: z.boolean().optional(),
  canBranch: z.boolean().optional(),
})

export const buildHistoryResponseSchema = z.object({
  repository: repositorySchema,
  prototype: prototypeSchema,
  builds: z.array(buildSchema),
  pagination: paginationSchema,
})

export const authorResultsSchema = z.object({
  authors: z.array(userSchema),
  nextCursor: z.string().nullable(),
})

const metadataSpace = /^[\s\u0085]$/u

function trimMetadata(value: string) {
  let start = 0
  let end = value.length
  while (start < end && metadataSpace.test(value.charAt(start))) start += 1
  while (end > start && metadataSpace.test(value.charAt(end - 1))) end -= 1
  return value.slice(start, end)
}

export const prototypeStartPageSchema = z.string().transform((value, context) => {
  const startPage = normalizeStartPage(trimMetadata(value) || "/")
  if (startPage !== null) return startPage
  context.addIssue({
    code: "custom",
    message: "Enter a local route of at most 2,048 bytes, such as /settings.",
  })
  return z.NEVER
})

export const prototypeEditSchema = z
  .object({
    name: z
      .string()
      .transform(trimMetadata)
      .refine((value) => value.length > 0, "Enter a prototype name.")
      .refine((value) => !/[\p{Cs}\0]/u.test(value), "Remove unsupported characters from the name.")
      .refine(
        // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Match server metadata limits in Unicode code points.
        (value) => [...value].length <= 255,
        "Use at most 255 characters for the prototype name.",
      ),
    description: z
      .string()
      .nullable()
      .transform((value) => (value === null ? null : trimMetadata(value) || null))
      .refine(
        (value) => !value || !/[\p{Cs}\0]/u.test(value),
        "Remove unsupported characters from the description.",
      )
      .refine(
        // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Match server metadata limits in Unicode code points.
        (value) => !value || [...value].length <= 500,
        "Use at most 500 characters for the description.",
      ),
    startPage: prototypeStartPageSchema
      .nullable()
      .transform((value) => value ?? "/")
      .optional(),
  })
  .strict()

export const apiErrorSchema = z.object({ error: z.string().min(1) })

export const routeQuerySchema = z.object({
  q: z.string().trim().max(200).default(""),
  author: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().positive().default(1),
  view: z.enum(["gallery", "list"]).default("gallery"),
  build: z.coerce.number().int().positive().optional(),
})

export const prototypeQuerySchema = z
  .object({
    build: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int())
      .optional(),
    view: z.enum(["gallery", "list", "minimized"]).optional(),
  })
  .strict()

const reviewQueryFlag = z.enum(["0", "1"]).optional()
/** The Build page's review sidebar state, kept in its URL so links and Back restore it. */
export const reviewQuerySchema = z.object({
  comment: z.coerce.number().int().positive().optional(),
  message: z.coerce.number().int().positive().optional(),
  notification: z.coerce.number().int().positive().optional(),
  commentSearch: z.string().max(200).default(""),
  commentBuild: reviewQueryFlag,
  commentPage: reviewQueryFlag,
  commentResolved: reviewQueryFlag,
  commentUnread: reviewQueryFlag,
  commentMine: reviewQueryFlag,
  commentParticipant: z.string().max(100).optional(),
})
