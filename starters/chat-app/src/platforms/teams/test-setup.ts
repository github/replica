// jsdom does not implement innerText. The adaptivecards library uses it for labels and text runs.
if (!("innerText" in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? ""
    },
    set(this: HTMLElement, value: string) {
      this.textContent = value
    },
  })
}
