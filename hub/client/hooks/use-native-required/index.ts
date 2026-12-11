import { useMergedRefs } from "@primer/react"
import { useCallback, type Ref } from "react"

export function useNativeRequired<T extends HTMLInputElement | HTMLTextAreaElement>(
  required: boolean | undefined,
  ref?: Ref<T>,
) {
  const setRequired = useCallback(
    (input: T | null) => {
      // Primer exposes required through ARIA; existing forms also use native validation.
      if (input) input.required = Boolean(required)
    },
    [required],
  )
  return useMergedRefs(ref, setRequired)
}
