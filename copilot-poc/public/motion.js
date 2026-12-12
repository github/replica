// Motion for the Copilot session page, built on anime.js v4 (vendor/anime.umd.min.js).
// Every helper is a no-op when the person prefers reduced motion, so content always appears immediately.
// Only transform and opacity are animated, so nothing reflows while it moves.
;(function () {
  const { animate, createTimeline, stagger, createSpring } = window.anime
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
  const reduced = () => reducedQuery.matches
  const spring = createSpring({ stiffness: 260, damping: 22 })
  const ENTER = { duration: 280, ease: "outCubic" }

  const motion = {
    // A new message rises into place.
    enter(el, { from = 10, delay = 0, axis = "y" } = {}) {
      if (reduced() || !el) return
      animate(el, { opacity: [0, 1], [axis === "x" ? "translateX" : "translateY"]: [from, 0], delay, ...ENTER })
    },

    // FLIP: elements that changed place in the layout glide from where they were to where they are now.
    // Used when the template page becomes the session, so the composer and canvas visibly travel, not jump.
    flip(els, before, scales = []) {
      if (reduced()) return
      els.forEach((el, i) => {
        const was = before[i]
        const now = el.getBoundingClientRect()
        if (!was || !now.width || !now.height) return
        const dx = was.left - now.left
        const dy = was.top - now.top
        const sx = scales[i] ? was.width / now.width : 1
        const sy = scales[i] ? was.height / now.height : 1
        el.style.transformOrigin = "0 0"
        animate(el, { translateX: [dx, 0], translateY: [dy, 0], scaleX: [sx, 1], scaleY: [sy, 1], duration: 520, ease: spring,
          onComplete: () => { el.style.transform = ""; el.style.transformOrigin = "" } })
      })
    },

    // Swap one element for another with a short crossfade.
    swap(oldEl, newEl) {
      oldEl.replaceWith(newEl)
      motion.enter(newEl, { from: 6 })
    },

    // The Delegation card arrives as a whole, then its lists fill in one item at a time.
    plan(card) {
      if (reduced() || !card) return
      createTimeline({ defaults: ENTER })
        .add(card, { opacity: [0, 1], translateY: [14, 0], scale: [0.985, 1] })
        .add(card.querySelectorAll("h4, li"), { opacity: [0, 1], translateX: [-6, 0], delay: stagger(35) }, "-=140")
        .add(card.querySelectorAll(".row > *"), { opacity: [0, 1], delay: stagger(60) }, "-=120")
    },

    // The team-memories line opens with its cards cascading in.
    memories(details) {
      details.addEventListener("toggle", () => {
        if (!details.open || reduced()) return
        animate(details.querySelectorAll(".mems > *"), { opacity: [0, 1], translateY: [-6, 0], delay: stagger(50), ...ENTER })
      })
    },

    // Three dots that breathe while Copilot is thinking.
    dots() {
      const wrap = document.createElement("span")
      wrap.className = "dots"
      wrap.setAttribute("aria-hidden", "true")
      for (let i = 0; i < 3; i++) wrap.append(document.createElement("i"))
      if (!reduced()) {
        animate(wrap.children, {
          translateY: [0, -4, 0], opacity: [0.35, 1, 0.35],
          duration: 900, ease: "inOutSine", loop: true, delay: stagger(140),
        })
      }
      return wrap
    },

    // A soft blinking caret at the end of a streaming reply.
    caret() {
      const caret = document.createElement("span")
      caret.className = "caret"
      caret.setAttribute("aria-hidden", "true")
      if (!reduced()) animate(caret, { opacity: [1, 0.15], duration: 520, ease: "inOutSine", loop: true, alternate: true })
      return caret
    },

    // Types a finished reply into `target` the way a streamed one arrives: a few words at a time,
    // re-rendered as markdown, with the caret at the end. Takes about a second, however long the text.
    type(target, text, render) {
      if (!target) return Promise.resolve()
      if (reduced()) { target.replaceChildren(render(text)); return Promise.resolve() }
      const caret = motion.caret()
      const words = text.split(/(\s+)/)
      const state = { n: 0 }
      return new Promise((resolve) => {
        animate(state, {
          n: words.length, duration: Math.min(1600, Math.max(700, words.length * 18)), ease: "linear", modifier: Math.round,
          onUpdate: () => {
            const md = render(words.slice(0, state.n).join(""))
            ;(md.lastElementChild ?? md).append(caret)
            target.replaceChildren(md)
          },
          onComplete: () => { target.replaceChildren(render(text)); resolve() },
        })
      })
    },

    // The Changes pane slides in from the right and its diff rows cascade.
    pane(pane) {
      if (reduced() || !pane) return
      createTimeline()
        .add(pane, { opacity: [0, 1], translateX: [28, 0], duration: 320, ease: "outExpo" })
        .add(pane.querySelectorAll(".fhead"), { opacity: [0, 1], delay: stagger(80), duration: 200 }, "-=200")
        .add([...pane.querySelectorAll("tbody tr")].slice(0, 40), { opacity: [0, 1], translateX: [8, 0], delay: stagger(12), duration: 220, ease: "outQuad" }, "-=180")
    },

    // Counts tick up to their value, as in "Changes +9 −3".
    count(el, to, prefix) {
      if (reduced()) { el.textContent = `${prefix}${to}`; return }
      const state = { n: 0 }
      animate(state, { n: to, duration: 600, ease: "outCubic", modifier: Math.round, onUpdate: () => { el.textContent = `${prefix}${state.n}` } })
    },

    // A springy pop when something important changes state (Build it → Create PR, the chip appearing).
    pop(el) {
      if (reduced() || !el) return
      animate(el, { scale: [0.9, 1], opacity: [0.4, 1], ease: spring })
    },

    // Buttons dip slightly under the pointer and spring back.
    press(el) {
      if (!el) return
      el.addEventListener("pointerdown", () => { if (!reduced()) animate(el, { scale: 0.94, duration: 90, ease: "outQuad" }) })
      const release = () => { if (!reduced()) animate(el, { scale: 1, ease: spring }) }
      el.addEventListener("pointerup", release)
      el.addEventListener("pointerleave", release)
    },

    // A session that is new in the sidebar slides in from the left.
    insert(el) {
      if (reduced() || !el) return
      animate(el, { opacity: [0, 1], translateX: [-12, 0], ...ENTER })
    },

    // The empty state's hero settles in when a new prototype starts.
    hero(root) {
      if (reduced() || !root) return
      createTimeline({ defaults: ENTER })
        .add(root.querySelector(".hero"), { scale: [0.8, 1], opacity: [0, 1], ease: spring })
        .add(root.querySelectorAll("h2, p"), { opacity: [0, 1], translateY: [8, 0], delay: stagger(70) }, "-=500")
    },
  }
  window.motion = motion
})()
