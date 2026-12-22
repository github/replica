import type { CopilotDestination } from "@utils/create-prototype-submission"

const KEY = "replica:hub:copilot-destination:v1"

/** Reads and saves the Copilot app destination last used to create a prototype in this browser. */
export const copilotDestinationPreference = {
  read(): CopilotDestination {
    try {
      const saved = localStorage.getItem(KEY)
      if (saved === null) return "session"
      if (saved === "session" || saved === "project") return saved
      console.error("The saved Copilot destination is invalid.")
      localStorage.removeItem(KEY)
    } catch {
      console.error("The Copilot destination could not be read.")
    }
    return "session"
  },
  save(destination: CopilotDestination) {
    try {
      localStorage.setItem(KEY, destination)
    } catch {
      console.error("The Copilot destination could not be saved.")
      try {
        localStorage.removeItem(KEY)
      } catch {
        console.error("The saved Copilot destination could not be cleared.")
      }
    }
  },
}
