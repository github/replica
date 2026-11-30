import { Prisma, type BuildState, type PrismaClient } from "../../../generated/prisma/client.ts"
import type { BuildArtifactUrl } from "../../build-artifacts/types.ts"
import { containsText } from "../contains-text/index.ts"
import { reviewablePrototypeWhere } from "../reviewable-prototype-where/index.ts"
import { selectGalleryAttribution } from "../select-gallery-attribution/index.ts"
import { selectGalleryBuild } from "../select-gallery-build/index.ts"
import { type RepositoryScope, visibleRepositoryWhere } from "../visible-repository-where/index.ts"

const pageSize = 24
const authorSelect = {
  id: true,
  profile: { select: { login: true, name: true, provider: true } },
} as const

export interface RepositoryIndexFilters {
  query: string
  authorId: string | null
  page: number
}

export async function findRepositoryIndex(
  database: Pick<PrismaClient, "$transaction" | "repository">,
  repositoryId: string,
  filters: RepositoryIndexFilters = { query: "", authorId: null, page: 1 },
  scope: RepositoryScope = null,
  buildArtifactUrl?: BuildArtifactUrl,
) {
  const repository = await database.repository.findFirst({
    where: { id: repositoryId, ...visibleRepositoryWhere(scope) },
    select: { id: true, nameWithOwner: true, defaultBranch: true },
  })
  if (!repository) return null

  const eligible = reviewablePrototypeWhere(repository)
  const search = filters.query ? `%${containsText(filters.query).contains}%` : null
  const attribution = selectGalleryAttribution(repository)
  // Prisma cannot filter by the same COALESCE-ordered Build used by the card.
  const filteredFrom =
    search || filters.authorId
      ? Prisma.sql`
          FROM (${attribution}) AS attribution
          ${search ? Prisma.sql`LEFT JOIN user_profiles AS owner ON owner.user_id = attribution.owner_id` : Prisma.empty}
          WHERE ${filters.authorId ? Prisma.sql`attribution.user_id = ${filters.authorId}::uuid` : Prisma.sql`TRUE`}
          ${
            search
              ? Prisma.sql`AND (
            attribution.name ILIKE ${search}
            OR attribution.description ILIKE ${search}
            OR attribution.branch_name ILIKE ${search}
            OR owner.login ILIKE ${search}
            OR owner.name ILIKE ${search}
            OR attribution.build_login ILIKE ${search}
          )`
              : Prisma.empty
          }
        `
      : null
  // Keep the count, page, and cards from the same database snapshot.
  const {
    records,
    totalCount,
    page,
    selectedAuthors,
    latestBuilds: buildSummaries,
    reviewBuilds,
  } = await database.$transaction(
    async (transaction) => {
      let totalCount: number
      if (filteredFrom) {
        const [count] = await transaction.$queryRaw<{ count: number }[]>(
          Prisma.sql`SELECT COUNT(*)::int AS count ${filteredFrom}`,
        )
        if (!count) throw new Error("The prototype search count was not returned.")
        totalCount = count.count
      } else {
        totalCount = await transaction.prototype.count({ where: eligible })
      }
      // A page past the end shows the last page, as a shared link may outlive results.
      const page = Math.min(filters.page, Math.max(1, Math.ceil(totalCount / pageSize)))
      const matchingIds = filteredFrom
        ? (
            await transaction.$queryRaw<{ id: string }[]>(Prisma.sql`
              SELECT attribution.id ${filteredFrom}
              ORDER BY attribution.registered_at DESC, attribution.id DESC
              LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
            `)
          ).map(({ id }) => id)
        : null
      const records = await transaction.prototype.findMany({
        where: { ...eligible, ...(matchingIds ? { id: { in: matchingIds } } : {}) },
        orderBy: [{ registeredAt: "desc" }, { id: "desc" }],
        skip: matchingIds ? 0 : (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          repositoryId: true,
          name: true,
          description: true,
          branchName: true,
          author: { select: authorSelect },
        },
      })
      // Prisma cannot order by COALESCE, so select fallback Builds in SQL.
      const latestBuilds =
        records.length > 0
          ? await transaction.$queryRaw<
              {
                prototypeId: string
                number: number
                state: BuildState
                authorProvider: string | null
                authorLogin: string | null
              }[]
            >(Prisma.sql`
              SELECT prototype.id AS "prototypeId", latest_build.number, latest_build.state,
                latest_build.author_provider AS "authorProvider",
                latest_build.author_login AS "authorLogin"
              FROM prototypes AS prototype
              JOIN LATERAL (${selectGalleryBuild()}) AS latest_build ON TRUE
              WHERE prototype.id IN (${Prisma.join(
                records.map(({ id }) => Prisma.sql`${id}::uuid`),
              )})
            `)
          : []
      // Select one preview per card, preferring a saved screenshot over a newer Build without one.
      const reviewBuilds =
        buildArtifactUrl && records.length > 0
          ? await transaction.$queryRaw<
              {
                prototypeId: string
                id: string
                number: number
                hasScreenshot: boolean
                hasDarkScreenshot: boolean
              }[]
            >(Prisma.sql`
              SELECT prototypes.id AS "prototypeId", review_build.*,
                EXISTS (
                  SELECT 1 FROM build_artifacts AS dark
                  WHERE dark.build_id = review_build.id AND dark.kind = 'screenshot'
                    AND dark.path = 'screenshots/desktop-dark.png'
                ) AS "hasDarkScreenshot"
              FROM prototypes
              JOIN LATERAL (
                SELECT builds.id, builds.number, (screenshot.id IS NOT NULL) AS "hasScreenshot"
                FROM builds
                JOIN build_artifacts AS dist
                  ON dist.build_id = builds.id AND dist.path = 'dist/index.html' AND dist.kind = 'dist'
                LEFT JOIN build_artifacts AS screenshot
                  ON screenshot.build_id = builds.id AND screenshot.path = 'screenshots/desktop.png'
                  AND screenshot.kind = 'screenshot'
                WHERE builds.prototype_id = prototypes.id AND builds.state = 'successful'
                ORDER BY (screenshot.id IS NOT NULL) DESC,
                  COALESCE(builds.workflow_created_at, builds.created_at) DESC, builds.number DESC
                LIMIT 1
              ) AS review_build ON TRUE
              WHERE prototypes.id IN (${Prisma.join(
                records.map(({ id }) => Prisma.sql`${id}::uuid`),
              )})
            `)
          : []
      // Name the selected user even when no card on this page belongs to them.
      const selectedAuthors = filters.authorId
        ? await transaction.$queryRaw<
            { id: string; login: string; name: string | null; provider: string }[]
          >(Prisma.sql`
            SELECT profile.user_id AS id, profile.login, profile.name, profile.provider
            FROM user_profiles AS profile
            WHERE profile.user_id = ${filters.authorId}::uuid
              AND EXISTS (
                SELECT 1 FROM (${attribution}) AS attribution
                WHERE attribution.user_id = profile.user_id
              )
          `)
        : []
      return { records, totalCount, page, selectedAuthors, latestBuilds, reviewBuilds }
    },
    { isolationLevel: "RepeatableRead" },
  )
  const currentRepository = await database.repository.findFirst({
    where: {
      id: repositoryId,
      defaultBranch: repository.defaultBranch,
      ...visibleRepositoryWhere(scope),
    },
    select: { id: true },
  })
  if (!currentRepository) return null
  const authors = new Map(
    selectedAuthors.map((author) => [author.id, { ...author, avatarUrl: null }]),
  )
  const latestBuilds = new Map(
    buildSummaries.map(({ prototypeId, ...build }) => [prototypeId, build] as const),
  )
  const previews = new Map(reviewBuilds.map(({ prototypeId, ...build }) => [prototypeId, build]))
  const prototypes = records.map((record) => {
    if (!record.name) throw new Error("A registered prototype must have a name.")
    if (record.author?.profile) {
      const { id, profile } = record.author
      authors.set(id, { id, ...profile, avatarUrl: null })
    }
    const latestBuild = latestBuilds.get(record.id)
    const preview = previews.get(record.id)
    function previewUrl(target: "preview" | "desktop" | "desktop-dark") {
      return preview && buildArtifactUrl
        ? buildArtifactUrl(preview.id, record.repositoryId, record.id, preview.number, target)
        : null
    }
    const desktopScreenshotUrl = preview?.hasScreenshot ? previewUrl("desktop") : null
    const desktopDarkScreenshotUrl = preview?.hasDarkScreenshot ? previewUrl("desktop-dark") : null
    return {
      id: record.id,
      repositoryId: record.repositoryId,
      name: record.name,
      description: record.description,
      branchName: record.branchName,
      authorId: record.author?.id ?? null,
      authorLogin: record.author
        ? (record.author.profile?.login ?? null)
        : latestBuild?.authorProvider === "github"
          ? latestBuild.authorLogin
          : null,
      canEdit: false,
      latestBuild: latestBuild ? { number: latestBuild.number, state: latestBuild.state } : null,
      // A Build without a screenshot is a review Build only when Hub can open its preview.
      reviewBuild:
        preview && (desktopScreenshotUrl || previewUrl("preview"))
          ? {
              number: preview.number,
              desktopScreenshotUrl,
              ...(desktopDarkScreenshotUrl ? { desktopDarkScreenshotUrl } : {}),
            }
          : null,
      builds: [],
    }
  })
  return {
    repository,
    prototypes,
    authors: [...authors.values()],
    pagination: {
      page,
      pageSize,
      totalCount,
      pageCount: Math.max(1, Math.ceil(totalCount / pageSize)),
    },
  }
}
