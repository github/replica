import { useMergedRefs } from "@primer/react"
import { useCallback, type Ref } from "react"

/**
 * Primer's TextInput and Textarea expose `required` only through ARIA, so browsers would
 * submit them empty. This ref restores native constraint validation on the field.
 */
export function useNativeRequired<T extends HTMLInputElement | HTMLTextAreaElement>(
  required: boolean | undefined,
  ref?: Ref<T>,
) {
  const setRequired = useCallback(
    (field: T | null) => {
      if (!field) return
      field.required = Boolean(required)
      // Clear the attribute when this ref detaches so a reused field never keeps a stale rule.
      return () => {
        field.required = false
      }
    },
    [required],
  )
  return useMergedRefs(ref, setRequired)
}
