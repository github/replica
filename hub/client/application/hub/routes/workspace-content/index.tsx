import { useEffect, useRef, useState } from "react"
import {
  isRouteErrorResponse,
  Navigate,
  Outlet,
  useOutletContext,
  useRevalidator,
  useRouteError,
} from "react-router"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { noRepositoryAccessLocation } from "@application/hub/no-repository-access-location"
import { ApiContractError } from "@application/hub/requests/api-contract-error"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { RouteErrorFeedback } from "@application/hub/route-error-feedback"
import { RouteFeedback } from "@application/hub/route-feedback"

export function ErrorBoundary() {
  const error: unknown = useRouteError()
  const workspace = useOutletContext<WorkspaceResponse | null>()
  const revalidator = useRevalidator()
  const checkStarted = useRef(false)
  const [sessionChecked, setSessionChecked] = useState(false)
  const unauthorized =
    (isRouteErrorResponse(error) ||
      error instanceof ApiRequestError ||
      error instanceof ApiContractError) &&
    error.status === 401
  const noAccess = unauthorized ? noRepositoryAccessLocation(error) : null
  const checkingSession = unauthorized && !noAccess && !sessionChecked

  useEffect(() => {
    if (!checkingSession || checkStarted.current) return
    checkStarted.current = true
    // An ended session makes the workspace show sign-in on this page; check only once to avoid a loop.
    void revalidator.revalidate().finally(() => setSessionChecked(true))
  }, [checkingSession, revalidator])

  if (noAccess) return <Navigate to={noAccess} replace />
  if (checkingSession) {
    return (
      <RouteFeedback
        kind="loading"
        heading="Checking your session"
        description="Checking your Hub session."
        embedded={Boolean(workspace)}
      />
    )
  }
  return <RouteErrorFeedback error={error} embedded={Boolean(workspace)} />
}

export default function WorkspaceContent() {
  return <Outlet context={useOutletContext<WorkspaceResponse | null>()} />
}
