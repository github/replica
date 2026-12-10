import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { beforeEach } from "vitest"

globalThis.IS_REACT_ACT_ENVIRONMENT = true

class ResizeObserverMock {
  constructor() {}

  disconnect() {}

  observe() {}

  unobserve() {}
}

Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  writable: true,
  value: ResizeObserverMock,
})

Object.defineProperty(Document.prototype, "adoptedStyleSheets", {
  configurable: true,
  writable: true,
  value: [],
})

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
})

// eslint-disable-next-line @typescript-eslint/unbound-method -- The original receiver is supplied with call below.
const nativeMatches = Element.prototype.matches
Object.defineProperty(Element.prototype, "matches", {
  configurable: true,
  writable: true,
  value(this: Element, selector: string) {
    // jsdom retains stale :focus-visible state; Primer's real polyfill tracks keyboard modality.
    if (
      selector === ":focus-visible" &&
      document.documentElement.hasAttribute("data-js-focus-visible")
    ) {
      return this === document.activeElement && this.classList.contains("focus-visible")
    }
    return nativeMatches.call(this, selector)
  },
})

// jsdom does not implement the modal APIs used by native dialogs.
Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
  configurable: true,
  writable: true,
  value(this: HTMLDialogElement) {
    this.open = true
  },
})

Object.defineProperty(HTMLDialogElement.prototype, "close", {
  configurable: true,
  writable: true,
  value(this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event("close"))
  },
})

// jsdom does not implement element scrolling, which Primer lists call while moving focus.
Object.defineProperty(Element.prototype, "scrollTo", {
  configurable: true,
  writable: true,
  value() {},
})

// Vitest resolves @primer/live-region-element's Node export, which does not define the element.
if (!customElements.get("live-region")) {
  customElements.define(
    "live-region",
    class extends HTMLElement {
      announce() {
        return Promise.resolve()
      }

      announceFromElement() {
        return Promise.resolve()
      }

      clear() {}
    },
  )
}

beforeEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  document.body.removeAttribute("style")
})
