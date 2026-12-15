import { Button } from "@primer/react"
import { useId, useRef, useState } from "react"

import { HubConfirmDialog } from "@components/hub-confirm-dialog"

/** Run history cannot tell us whether this request will create a new consent grant. */
export function RequestLearningRun({
  path,
  repositoryName,
}: {
  path: string
  repositoryName: string
}) {
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const formId = useId()

  return (
    <>
      <Button ref={trigger} type="button" variant="default" onClick={() => setConfirming(true)}>
        Find learnings now
      </Button>
      {confirming ? (
        <HubConfirmDialog
          title="Find learnings now?"
          descriptionId="learning-run-consent"
          closeLabel="Close run confirmation"
          cancelLabel="Cancel"
          confirmLabel="Confirm and run"
          confirmVariant="primary"
          confirmForm={formId}
          returnFocusRef={trigger}
          onCancel={() => setConfirming(false)}
        >
          <form id={formId} action={path} method="post" onSubmit={() => setConfirming(false)}>
            <p id="learning-run-consent">
              By confirming, you allow Hub to import review comments from{" "}
              <strong>{repositoryName}</strong> for this run and future runs. You can stop imports
              in Learning settings. If imports are already off, this request won&apos;t turn them
              on.
            </p>
          </form>
        </HubConfirmDialog>
      ) : null}
    </>
  )
}
