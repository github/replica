import { renderHook } from "@testing-library/react"
import { useRevalidator } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { useRevalidateWhile } from "."

vi.mock("react-router", () => ({ useRevalidator: vi.fn() }))

describe("useRevalidateWhile()", () => {
  it("reloads route data on an interval only while active and idle", () => {
    vi.useFakeTimers()
    const revalidate = vi.fn().mockResolvedValue(undefined)
    const revalidator = { state: "idle", revalidate }
    vi.mocked(useRevalidator).mockImplementation(
      () => revalidator as unknown as ReturnType<typeof useRevalidator>,
    )
    const { rerender } = renderHook(({ active }) => useRevalidateWhile(active, 5_000), {
      initialProps: { active: true },
    })

    vi.advanceTimersByTime(5_000)
    expect(revalidate).toHaveBeenCalledTimes(1)

    revalidator.state = "loading"
    vi.advanceTimersByTime(5_000)
    expect(revalidate).toHaveBeenCalledTimes(1)

    revalidator.state = "idle"
    rerender({ active: false })
    vi.advanceTimersByTime(20_000)
    expect(revalidate).toHaveBeenCalledTimes(1)
  })
})
