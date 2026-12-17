import { useCallback, useEffect, useState } from "react"

import { changeEvent, storageKey } from "./constants"
import { previewPreferenceCopy } from "./en"

type Remote = {
  fullScreenPreview?: boolean
  error?: string
  revision?: string
  onChange: (fullScreenPreview: boolean) => Promise<void>
}

export function useShareFullScreenPreview(remote?: Remote) {
  const remoteMode = Boolean(remote)
  const remoteRevision = remote?.revision
  const remoteValue = remote?.fullScreenPreview
  const remoteError = remote?.error
  const readPreference = useCallback(() => {
    if (remoteMode)
      return {
        revision: remoteRevision,
        fullScreenPreview: remoteValue ?? true,
        error: remoteError ?? "",
      }
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved !== null && saved !== "true" && saved !== "false")
        throw new Error(previewPreferenceCopy.invalid)
      return { revision: undefined, fullScreenPreview: saved !== "false", error: "" }
    } catch {
      return {
        revision: undefined,
        fullScreenPreview: true,
        error: previewPreferenceCopy.readError,
      }
    }
  }, [remoteMode, remoteRevision, remoteValue, remoteError])
  const [stored, setPreference] = useState(readPreference)
  const preference = stored.revision === remoteRevision ? stored : readPreference()

  useEffect(() => {
    if (remoteMode) return
    function changed() {
      setPreference(readPreference())
    }
    window.addEventListener(changeEvent, changed)
    window.addEventListener("storage", changed)
    return () => {
      window.removeEventListener(changeEvent, changed)
      window.removeEventListener("storage", changed)
    }
  }, [readPreference, remoteMode])

  return {
    fullScreenPreview: preference.fullScreenPreview,
    error: preference.error,
    onChange: (fullScreenPreview: boolean) => {
      const revision = remoteRevision
      if (remote) {
        setPreference({ revision, fullScreenPreview, error: "" })
        void remote.onChange(fullScreenPreview).catch((error: unknown) =>
          setPreference((previous) =>
            previous.revision === revision && previous.fullScreenPreview === fullScreenPreview
              ? {
                  ...previous,
                  error: error instanceof Error ? error.message : previewPreferenceCopy.writeError,
                }
              : previous,
          ),
        )
        return
      }
      let error = ""
      try {
        localStorage.setItem(storageKey, String(fullScreenPreview))
        window.dispatchEvent(new Event(changeEvent))
      } catch {
        error = previewPreferenceCopy.writeError
      }
      setPreference({ revision, fullScreenPreview, error })
    },
  }
}
