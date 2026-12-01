import { Button } from "@primer/react-brand"
import { useRef, useState } from "react"

import { CanvasDialog } from "@components/prototype-canvas-dialog"

/** Run history cannot tell us whether this request will create a new consent grant. */
export function RequestLearningRun({
  path,
  repositoryName,
  authenticityToken,
}: {
  path: string
  repositoryName: string
  authenticityToken: string
}) {
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  return (
    <>
      <Button ref={trigger} type="button" variant="secondary" onClick={() => setConfirming(true)}>
        Find learnings now
      </Button>
      {confirming ? (
        <CanvasDialog
          title="Find learnings now?"
          descriptionId="learning-run-consent"
          closeLabel="Close run confirmation"
          returnFocusRef={trigger}
          onClose={() => setConfirming(false)}
        >
          <p id="learning-run-consent">
            By confirming, you allow Hub to import review comments from{" "}
            <strong>{repositoryName}</strong> for this run and future runs. You can stop imports in
            Learning settings. If imports are already off, this request won&apos;t turn them on.
          </p>
          <form
            action={path}
            className="learnings-page__run-actions"
            method="post"
            onSubmit={() => setConfirming(false)}
          >
            <input type="hidden" name="authenticity_token" value={authenticityToken} />
            <Button type="button" variant="subtle" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Confirm and run
            </Button>
          </form>
        </CanvasDialog>
      ) : null}
    </>
  )
}
