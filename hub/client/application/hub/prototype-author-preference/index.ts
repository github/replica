import { z } from "zod"

/** Reads and saves the remembered prototype User filter for one viewer and repository. */
export function prototypeAuthorPreference(viewerId: string, repositoryId: string) {
  const key = `replica:hub:prototype-author:v1:${viewerId}:${repositoryId}`

  return {
    read() {
      try {
        const saved = localStorage.getItem(key)
        if (saved === null || saved === "" || saved === "me") return saved ?? "me"
        if (z.uuid().safeParse(saved).success) return saved
        console.error("The saved prototype user filter is invalid.")
        localStorage.removeItem(key)
      } catch {
        console.error("The prototype user filter could not be read.")
      }
      return ""
    },
    save(author: string) {
      try {
        localStorage.setItem(key, author)
        return true
      } catch {
        console.error("The prototype user filter could not be saved.")
        try {
          localStorage.removeItem(key)
        } catch {
          console.error("The saved prototype user filter could not be cleared.")
        }
        return false
      }
    },
  }
}
