import { useState, type ComponentProps } from "react"

import { ImprovementThreads } from ".."

export function ResolvableNotes(props: ComponentProps<typeof ImprovementThreads>) {
  const [threads, setThreads] = useState(props.threads)
  return (
    <ImprovementThreads
      {...props}
      threads={threads}
      onResolve={(thread) => {
        setThreads((items) =>
          items.map((item) => (item.id === thread.id ? { ...item, status: "resolved" } : item)),
        )
        return Promise.resolve(true)
      }}
      onDelete={(thread) => {
        setThreads((items) => items.filter((item) => item.id !== thread.id))
        return Promise.resolve(true)
      }}
      onDeleteSelected={(selected) => {
        setThreads((items) => items.filter((item) => !selected.some((note) => note.id === item.id)))
        return Promise.resolve(true)
      }}
      onRetrySelected={(selected) => {
        setThreads((items) =>
          items.map((item) =>
            selected.some((note) => note.id === item.id)
              ? {
                  ...item,
                  status: "open",
                  originalPending: true,
                  retryStatus: undefined,
                  revision: item.revision + 1,
                }
              : item,
          ),
        )
        return Promise.resolve(true)
      }}
      onFixSelected={(selected) => {
        const ids = new Set(selected.map((item) => item.id))
        setThreads((items) =>
          items.map((item) =>
            ids.has(item.id)
              ? {
                  ...item,
                  status: "sent",
                  originalPending: false,
                  messages: item.messages.map((entry) => ({ ...entry, pending: false })),
                }
              : item,
          ),
        )
        return Promise.resolve(true)
      }}
    />
  )
}

export function FailedResolution(props: ComponentProps<typeof ImprovementThreads>) {
  const [error, setError] = useState("")
  return (
    <ImprovementThreads
      {...props}
      error={error}
      onResolve={() => {
        setError("The note could not be resolved. Try again.")
        return Promise.resolve(false)
      }}
    />
  )
}

export function FailedDeletion(props: ComponentProps<typeof ImprovementThreads>) {
  const [error, setError] = useState("")
  return (
    <ImprovementThreads
      {...props}
      error={error}
      onDeleteSelected={() => {
        setError("The selected notes could not be deleted. Try again.")
        return Promise.resolve(false)
      }}
    />
  )
}
