import { redirect } from "react-router"
import type { LoaderFunctionArgs } from "react-router"

import { readRecordIdentifier } from "@application/hub/read-record-identifier"

/** Keep existing evaluation links pointing at the combined Learning settings. */
export function clientLoader({ params }: LoaderFunctionArgs) {
  const id = readRecordIdentifier(params.repositoryId, "repository")
  return redirect(`/repositories/${id}/learnings/settings`)
}
