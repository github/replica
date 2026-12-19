import { FormControl, Textarea, TextInput } from "@primer/react"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useNativeRequired } from "."

function Form({
  required = true,
  attached = true,
  onSubmit,
}: {
  required?: boolean
  attached?: boolean
  onSubmit: () => void
}) {
  const inputRef = useNativeRequired<HTMLInputElement>(required)
  const textareaRef = useNativeRequired<HTMLTextAreaElement>(required)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <FormControl required={required}>
        <FormControl.Label>Name</FormControl.Label>
        <TextInput ref={attached ? inputRef : undefined} />
      </FormControl>
      <FormControl required={required}>
        <FormControl.Label>Reason</FormControl.Label>
        <Textarea ref={attached ? textareaRef : undefined} />
      </FormControl>
      <button type="submit">Save</button>
    </form>
  )
}

describe("useNativeRequired()", () => {
  it("blocks submitting empty Primer fields until they have values", () => {
    const submitted = vi.fn()
    render(<Form onSubmit={submitted} />)
    const name = screen.getByRole<HTMLInputElement>("textbox", { name: /^Name/ })
    const reason = screen.getByRole<HTMLTextAreaElement>("textbox", { name: /^Reason/ })

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(submitted).not.toHaveBeenCalled()
    expect(name.validity.valueMissing).toBe(true)
    expect(reason.validity.valueMissing).toBe(true)

    fireEvent.change(name, { target: { value: "Checkout" } })
    fireEvent.change(reason, { target: { value: "Clearer wording" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(submitted).toHaveBeenCalledOnce()
  })

  it("stops blocking submission when a field becomes optional or loses the ref", () => {
    const submitted = vi.fn()
    const { rerender } = render(<Form onSubmit={submitted} />)
    const form = screen.getByRole("button", { name: "Save" }).closest("form")!

    rerender(<Form required={false} onSubmit={submitted} />)
    form.requestSubmit()
    expect(submitted).toHaveBeenCalledOnce()

    rerender(<Form onSubmit={submitted} />)
    form.requestSubmit()
    expect(submitted).toHaveBeenCalledOnce()

    rerender(<Form attached={false} onSubmit={submitted} />)
    form.requestSubmit()
    expect(submitted).toHaveBeenCalledTimes(2)
  })
})
