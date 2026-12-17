import { data, useFetcher, useOutletContext } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { recordIdentifierSchema, workspaceResponseSchema } from "@application/hub/contracts"
import {
  evaluationSettingsResponseSchema,
  learningMutationResponseSchema,
  learningSettingsInputSchema,
  learningSettingsResponseSchema,
} from "@application/hub/learnings-contracts"
import type { LearningSettingsInput } from "@application/hub/learnings-contracts/types"
import { RepositoryWorkspace } from "@features/repository-workspace"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { repositoryWorkspace } from "@application/hub/view-models/repository-workspace"
import { LearningSettingsPage } from "@pages/learning-settings-page"
import type { LearningSettingsChange } from "@pages/learning-settings-page/types"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"
import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "learnings" } satisfies WorkspaceRouteHandle

function repositoryId(params: LoaderFunctionArgs["params"]) {
  const parsed = recordIdentifierSchema.safeParse(params.repositoryId)
  if (!parsed.success) throw new Response("Invalid repository identifier.", { status: 400 })
  return parsed.data.toLowerCase()
}

export async function clientLoader({ request, params }: LoaderFunctionArgs) {
  const id = repositoryId(params)
  const response = await requestProductJson(
    request,
    `/api/repositories/${id}/learnings/evaluations`,
    evaluationSettingsResponseSchema,
  )
  if (response.repository.id !== id) {
    throw new Response("This repository is not available.", { status: 404 })
  }
  return response
}

export async function clientAction({ request, params }: ActionFunctionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return data({ saved: false, error: "Method not allowed." }, { status: 405 })
  }
  const id = repositoryId(params)
  const form = await request.formData()
  const setting = form.get("setting")
  const allowed = form.get("allowed")
  try {
    if (setting === "monthlyBudgetCredits" || setting === "enabled" || setting === "screenshots") {
      const budget = setting === "monthlyBudgetCredits"
      if (typeof allowed !== "string" || (!budget && allowed !== "true" && allowed !== "false")) {
        return data({ saved: false, error: "Choose a valid evaluation setting." }, { status: 422 })
      }
      const result = await requestProductJson(
        request,
        budget
          ? "/api/learnings/evaluation-budget"
          : `/api/repositories/${id}/learnings/evaluations`,
        learningMutationResponseSchema,
        { method: "PATCH", body: { [setting]: budget ? allowed.trim() : allowed === "true" } },
      )
      return data({ saved: true, notice: result.notice })
    }
    const input: LearningSettingsInput =
      setting === "notes" && (allowed === "true" || allowed === "false")
        ? { notes: allowed === "true" }
        : setting === "reviewComments" && (allowed === "true" || allowed === "false")
          ? { reviewComments: allowed === "true" }
          : {}
    const parsed = learningSettingsInputSchema.safeParse(input)
    if (!parsed.success) {
      return data(
        { saved: false, error: "Choose a Learning setting and try again." },
        { status: 422 },
      )
    }
    await requestProductJson(
      request,
      `/api/repositories/${id}/learnings/settings`,
      learningSettingsResponseSchema,
      { method: "PATCH", body: parsed.data },
    )
    return data({ saved: true, notice: "Learning settings saved." })
  } catch (error) {
    if (error instanceof Response) {
      return data({ saved: false, error: await error.text() }, { status: error.status })
    }
    if (error instanceof ApiRequestError && [403, 404, 409, 422, 502, 503].includes(error.status)) {
      return data({ saved: false, error: error.message }, { status: error.status })
    }
    return productActionError(error)
  }
}

export function meta({ loaderData }: { loaderData?: { repository: { nameWithOwner: string } } }) {
  return [
    {
      title: loaderData
        ? `Learning settings - ${loaderData.repository.nameWithOwner} - Replica Hub`
        : "Replica Hub",
    },
  ]
}

export default function LearningSettings({
  loaderData,
}: {
  loaderData: Awaited<ReturnType<typeof clientLoader>>
}) {
  const workspace = workspaceResponseSchema.parse(useOutletContext<unknown>())
  const fetcher = useFetcher<{ saved: boolean; error?: string; notice?: string }>()
  const busy = fetcher.state !== "idle"
  const pageWorkspace = {
    ...repositoryWorkspace(workspace, loaderData.repository),
    learningsPath: `/repositories/${loaderData.repository.id}/learnings`,
    selectedSection: "learnings" as const,
  }
  const data = {
    ...pageWorkspace,
    repositoryName: loaderData.repository.nameWithOwner,
    learningsPath: `/repositories/${loaderData.repository.id}/learnings`,
    monthlyBudgetCredits: loaderData.monthlyBudgetCredits,
    usedCredits: loaderData.usedCredits,
    changeBudget: loaderData.permissions.changeBudget,
    repositorySettings:
      "enabled" in loaderData
        ? {
            enabled: loaderData.enabled,
            screenshots: loaderData.screenshots,
            notes: loaderData.notes,
            reviewComments: loaderData.reviewComments,
          }
        : null,
  }

  return (
    <RepositoryWorkspace data={pageWorkspace}>
      <LearningSettingsPage
        busy={busy}
        data={data}
        error={!busy && fetcher.data?.saved === false ? (fetcher.data.error ?? null) : null}
        notice={!busy && fetcher.data?.saved ? (fetcher.data.notice ?? null) : null}
        onChange={(change: LearningSettingsChange) => {
          const [setting, value] = Object.entries<string | boolean>(change)[0]!
          void fetcher.submit({ setting, allowed: String(value) }, { method: "post" })
        }}
      />
    </RepositoryWorkspace>
  )
}
