import { z } from "zod"

import {
  prototypeResponseSchema,
  prototypeSchema,
  prototypeStartPageSchema,
  recordIdentifierSchema,
  repositorySchema,
} from "../contracts"

const identifier = z.number().int().positive()
const httpUrl = z.url({ protocol: /^https?$/ })
const timestamp = z.iso.datetime({ offset: true })

const routeSegment = z
  .string()
  .regex(/^[a-z0-9._~-]+$/i)
  .refine((value) => value !== "." && value !== "..")

export const productTemplateIdSchema = routeSegment
export const productShareIdSchema = routeSegment
export const productStartPageSchema = prototypeStartPageSchema.nullable()

export const productTemplateSchema = z.object({
  id: productTemplateIdSchema,
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  description: z.string(),
  route: productStartPageSchema,
  previewUrl: httpUrl.nullable(),
  screenshotUrl: httpUrl.nullable(),
  darkScreenshotUrl: httpUrl.nullable().optional(),
  buildNumber: identifier.nullable(),
})

export const productCatalogResponseSchema = z.object({
  repository: repositorySchema,
  templates: z.array(productTemplateSchema),
  canCreate: z.boolean(),
  submissionMode: z.enum(["copy", "copilot"]).optional(),
})

export const productTemplateResponseSchema = z.object({
  repository: repositorySchema,
  template: productTemplateSchema,
  canCreate: z.boolean(),
  submissionMode: z.enum(["copy", "copilot"]).optional(),
  initialRoute: z.string().optional(),
  controlsIdentity: z.string().min(1).max(128).optional(),
})

export const productCandidateSchema = z.object({
  id: z.union([identifier, recordIdentifierSchema]),
  branchName: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  startPage: productStartPageSchema,
  startPageImported: z.boolean().optional(),
  startPageImportError: z.string().nullable().optional(),
})

export const productManagementResponseSchema = z.object({
  repository: repositorySchema,
  registered: z.array(
    prototypeSchema
      .pick({ id: true, branchName: true, name: true, description: true, canEdit: true })
      .extend({
        startPage: productStartPageSchema,
        startPageImported: z.boolean().optional(),
        startPageImportError: z.string().nullable().optional(),
      }),
  ),
  candidates: z.array(productCandidateSchema),
  canManage: z.boolean(),
})

export const productShareLinkSchema = z.object({
  id: z.union([identifier, recordIdentifierSchema]),
  shareId: productShareIdSchema,
  repositoryId: recordIdentifierSchema,
  prototypeId: recordIdentifierSchema,
  buildNumber: identifier,
  label: z.string().min(1).max(100),
  createdBy: z.string().min(1),
  createdAt: timestamp,
  expiresAt: timestamp,
  revokedAt: timestamp.nullable(),
  // Public share export links only.
  url: httpUrl.optional(),
  exportStatus: z
    .enum(["pending", "ready", "updating", "failed", "revoking"])
    .nullable()
    .optional(),
  hasPassword: z.boolean().optional(),
})

/** Matches Hub's minimum for a public link password, counted in Unicode characters. */
export const minimumSharePasswordCharacters = 16

const productSharePasswordSchema = z
  .string()
  .refine(
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Match the server password minimum in normalized Unicode code points.
    (value) => [...value.normalize("NFC")].length >= minimumSharePasswordCharacters,
    `Use a password with at least ${minimumSharePasswordCharacters} characters.`,
  )
  .refine(
    (value) => new TextEncoder().encode(value).byteLength <= 256,
    "Use at most 256 bytes for the password.",
  )

export const productSharePasswordInputSchema = z
  .object({ password: productSharePasswordSchema.nullable() })
  .strict()

export const productShareInputSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, "Enter a link label.")
      .refine(
        (value) => new TextEncoder().encode(value).byteLength <= 100,
        "Use at most 100 bytes for the link label.",
      ),
    expiration: z.enum(["one_day", "seven_days", "thirty_days"]),
    buildNumber: identifier,
    password: productSharePasswordSchema.optional(),
  })
  .strict()

export const productSharingResponseSchema = z.object({
  resource: prototypeResponseSchema,
  links: z.array(productShareLinkSchema),
  enabled: z.boolean(),
  canManage: z.boolean(),
  expirationOptions: z.array(z.enum(["one_day", "seven_days", "thirty_days"])),
  backend: z.enum(["legacy", "export"]).optional(),
  // Export links only: false while an administrator allows links without a password.
  passwordRequired: z.boolean().optional(),
  selectedBuildShareable: z.boolean().optional(),
  shareableBuilds: z.array(identifier).optional(),
})

export const productSharingSettingsSchema = z.object({
  enabled: z.boolean(),
  canAdminister: z.boolean(),
  activeLinkCount: z.number().int().nonnegative(),
  // Null or absent when this Hub can't protect public links with a password.
  passwordRequirement: z.enum(["required", "optional"]).nullable().optional(),
  // Hosted Hubs turn public sharing on or off through their deployment.
  deploymentControlled: z.boolean().optional(),
})

export const productSharingSettingsInputSchema = z
  .object({
    operation: z.enum(["enable", "disable", "require_passwords", "allow_optional_passwords"]),
    confirmed: z.literal(true),
  })
  .strict()

export const productPublicResponseSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("active"),
    label: z.string().min(1),
    prototypeName: z.string().min(1),
    buildNumber: identifier,
    previewUrl: httpUrl,
    expiresAt: timestamp,
    controlsIdentity: z.string().min(1).max(128),
    controlsOrigin: httpUrl,
  }),
  z.object({
    state: z.enum(["expired", "revoked", "disabled"]),
    label: z.string().min(1),
  }),
])

export const productPrototypePublishingSchema = z.object({
  canAdminister: z.boolean(),
  // False when this Hub does not publish Builds to the private prototype service.
  available: z.boolean(),
  repositories: z.array(
    z.object({
      id: z.uuid(),
      nameWithOwner: z.string().min(1),
      enabled: z.boolean(),
      lastPublishedAt: timestamp.nullable(),
    }),
  ),
})

export const productPrototypePublishingInputSchema = z.object({ enabled: z.boolean() }).strict()

export const productMutationResponseSchema = z.object({ notice: z.string().min(1) })
export const productLinkCreatedResponseSchema = productMutationResponseSchema.extend({
  link: productShareLinkSchema,
})
