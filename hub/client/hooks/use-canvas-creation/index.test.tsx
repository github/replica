import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { creationCatalog } from "@/storybook/fixtures/creation-catalog"
import type { HubStatus } from "@utils/prototype-canvas/types"

import { useCanvasCreation } from "."

const connected: HubStatus = {
  state: "undiscovered",
  hubOrigin: "https://hub.example.com",
  repository: "github/prototype",
  branch: "booking",
}

describe("useCanvasCreation()", () => {
  it.each([200, 403])(
    "ignores an old catalog response with status %s after changing Hub",
    async (status) => {
      let finish: ((response: Response) => void) | undefined
      const fetch = vi
        .fn<() => Promise<Response>>()
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            }),
        )
        .mockResolvedValueOnce(Response.json(creationCatalog))
      vi.stubGlobal("fetch", fetch)
      const { result, rerender } = renderHook((hub: HubStatus) => useCanvasCreation("local", hub), {
        initialProps: connected,
      })
      rerender({ ...connected, hubOrigin: "https://new.example.com" })
      await waitFor(() =>
        expect(result.current.catalog).toEqual({ kind: "ready", data: creationCatalog }),
      )
      await act(async () => {
        if (!finish) throw new Error("Expected the previous catalog request.")
        finish(
          Response.json(
            status === 200 ? { ...creationCatalog, templates: [] } : { error: "Access denied" },
            { status },
          ),
        )
        await Promise.resolve()
      })
      expect(result.current.catalog).toEqual({ kind: "ready", data: creationCatalog })
    },
  )

  it.each([200, 409])(
    "does not apply an old submission result with status %s to another checkout",
    async (status) => {
      let finish: ((response: Response) => void) | undefined
      vi.stubGlobal(
        "fetch",
        vi.fn((_path: string, options?: RequestInit) =>
          options?.method === "POST"
            ? new Promise<Response>((resolve) => {
                finish = resolve
              })
            : Promise.resolve(Response.json(creationCatalog)),
        ),
      )
      const { result, rerender } = renderHook((hub: HubStatus) => useCanvasCreation("local", hub), {
        initialProps: connected,
      })
      await waitFor(() => expect(result.current.catalog.kind).toBe("ready"))
      let submission: Promise<void> | undefined
      act(() => {
        submission = result.current.onSubmit({
          brief: "Help pet owners book a stay.",
          templateId: "default",
          details: { change: "", audience: "", outcome: "" },
        })
      })
      expect(result.current.busy).toBe(true)
      rerender({ ...connected, branch: "care-options" })
      await waitFor(() => expect(result.current.catalog.kind).toBe("ready"))
      await act(async () => {
        if (!finish) throw new Error("Expected the previous creation request.")
        finish(
          Response.json(status === 200 ? { requested: true } : { error: "Checkout changed" }, {
            status,
          }),
        )
        await submission
      })
      expect(result.current.sent).toBe(false)
      expect(result.current.error).toBe("")
      expect(result.current.busy).toBe(false)
    },
  )

  it.each([200, 409])(
    "clears a completed submission result with status %s when the Hub changes",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn((_path: string, options?: RequestInit) =>
          Promise.resolve(
            options?.method === "POST"
              ? Response.json(status === 200 ? { requested: true } : { error: "Access denied" }, {
                  status,
                })
              : Response.json(creationCatalog),
          ),
        ),
      )
      const { result, rerender } = renderHook((hub: HubStatus) => useCanvasCreation("local", hub), {
        initialProps: connected,
      })
      await waitFor(() => expect(result.current.catalog.kind).toBe("ready"))
      await act(() =>
        result.current.onSubmit({
          brief: "Help pet owners book a stay.",
          templateId: "default",
          details: { change: "", audience: "", outcome: "" },
        }),
      )
      expect(result.current.sent || Boolean(result.current.error)).toBe(true)
      rerender({ ...connected, hubOrigin: "https://new.example.com" })
      await waitFor(() => expect(result.current.catalog.kind).toBe("ready"))
      expect(result.current.sent).toBe(false)
      expect(result.current.error).toBe("")
    },
  )
})
