import "@testing-library/jest-dom/vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BlockKit, BlockList } from "./index"

describe("BlockList", () => {
  beforeEach(() => {
    // React logs every error that an error boundary catches.
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("names the block that cannot render and keeps the others", () => {
    render(
      <BlockKit colorScheme="light" onAction={() => {}} surface="message">
        <BlockList
          blocks={[
            { type: "header", text: { type: "plain_text", text: "Still here" } },
            "not a block" as never,
            { type: "divider" },
          ]}
        />
      </BlockKit>,
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("This payload could not be rendered")
    expect(alert).toHaveTextContent("blocks[1]")
    expect(screen.getByText("Still here")).toBeInTheDocument()
  })

  it("explains a payload that is not a list of blocks", () => {
    render(
      <BlockKit colorScheme="light" onAction={() => {}} surface="message">
        <BlockList blocks={"oops" as never} />
      </BlockKit>,
    )

    expect(screen.getByRole("alert")).toHaveTextContent("Expected an array of blocks")
  })
})
