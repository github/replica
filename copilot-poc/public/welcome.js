// Welcome, in Replica's own layout (hub/client/pages/welcome-page): a centred introduction, the intro video card,
// then the four action cards in a 2×2 grid (including the Agents and Humans field guide), and Hide welcome.
// Two changes from Replica: Replica's AsciiGradient field runs down the right (dither.js), its palettes wiping one into the next, and it moves with the Storybook
// agent-patterns motion (ap-rise, ap-emerge, ap-trace, ap-orbit in app.css). Reduced motion turns all of it off.
;(() => {
  // Copy from Replica's welcome-data view model, unchanged.
  const COPY = {
    heading: "Getting started with Replica × Agents and Humans",
    headingLead: "Getting started with",
    headingName: "Replica",
    description: "Turn an idea into an interactive prototype.",
    video: {
      title: "Learn how Replica works",
      description:
        "Watch how product ideas become interactive prototypes your team can try, discuss, and refine.",
      id: "J2Z28CwIfsA",
      url: "https://www.youtube.com/watch?v=J2Z28CwIfsA",
    },
    cards: [
      {
        title: "Learn about Replica",
        description: "See how Replica connects prototypes and team feedback.",
        href: "https://github.com/github/replica#readme",
        external: true,
      },
      {
        title: "Getting started",
        description: "Create, try, and share your first prototype step by step.",
        href: "https://github.com/github/replica/blob/main/docs/getting-started.md",
        external: true,
      },
      {
        title: "Agents and Humans",
        description:
          "Learn about Replica × Agents and Humans: its capabilities, the roadmap and the community backlog.",
        href: "https://agentsandhumans.ai/",
        external: true,
      },
      {
        title: "Create a prototype",
        description: "Turn an idea into a prototype with GitHub Copilot.",
        href: "#/create",
        external: false,
      },
    ],
    hide: {
      label: "Hide welcome",
      description: "Hide Welcome from the sidebar. You can still visit /welcome.",
    },
  }

  const h = (tag, props = {}, ...children) => {
    const node = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
      if (k === "style") node.style.cssText = v
      else if (k.startsWith("aria") || k.startsWith("data"))
        node.setAttribute(
          k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
          v,
        )
      else node[k] = v
    }
    node.append(...children.filter((c) => c != null && c !== false))
    return node
  }
  const icon = (d) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 16 16")
    svg.setAttribute("class", "ic")
    svg.setAttribute("aria-hidden", "true")
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
    path.setAttribute("fill", "currentColor")
    path.setAttribute("d", d)
    svg.append(path)
    return svg
  }
  const EXTERNAL =
    "M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.780a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z"
  const PLUS =
    "M7.75 2a.75.75 0 0 1 .75.75V7h4.25a.75.75 0 0 1 0 1.5H8.5v4.25a.75.75 0 0 1-1.5 0V8.5H2.75a.75.75 0 0 1 0-1.5H7V2.75A.75.75 0 0 1 7.75 2Z"
  const BOOK =
    "M0 1.75A.75.75 0 0 1 .75 1h4.253c1.227 0 2.317.59 3 1.501A3.743 3.743 0 0 1 11.006 1h4.245a.75.75 0 0 1 .75.75v10.5a.75.75 0 0 1-.75.75h-4.507a2.25 2.25 0 0 0-1.591.659l-.622.621a.75.75 0 0 1-1.06 0l-.622-.621A2.25 2.25 0 0 0 5.258 13H.75a.75.75 0 0 1-.75-.75Zm7.251 10.324.004-5.073-.002-2.253A2.25 2.25 0 0 0 5.003 2.5H1.5v9h3.757a3.75 3.75 0 0 1 1.994.574ZM8.755 4.75l-.004 7.322a3.752 3.752 0 0 1 1.992-.572H14.5v-9h-3.495a2.25 2.25 0 0 0-2.25 2.25Z"
  const QUESTION =
    "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.92 6.085h.001a.749.749 0 1 1-1.342-.67c.169-.339.436-.701.849-.977C6.845 4.16 7.369 4 8 4a2.756 2.756 0 0 1 1.637.525c.503.377.863.965.863 1.725 0 .448-.115.830-.329 1.150-.205.307-.470.513-.692.662-.109.072-.220.138-.313.195l-.006.004a6.240 6.240 0 0 0-.260.160.952.952 0 0 0-.276.245.750.750 0 0 1-1.248-.832c.184-.264.420-.489.692-.661.103-.067.207-.132.313-.195l.007-.004c.100-.061.182-.110.258-.161a.969.969 0 0 0 .277-.245C8.960 6.514 9 6.427 9 6.250a.612.612 0 0 0-.262-.525A1.270 1.270 0 0 0 8 5.500c-.369 0-.595.090-.740.187a1.010 1.010 0 0 0-.340.398ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"
  // Octicons people (MIT), for the Agents and Humans field guide.
  const PEOPLE =
    "M2 5.5a3.5 3.5 0 1 1 5.898 2.549 5.508 5.508 0 0 1 3.034 4.084.75.75 0 1 1-1.482.235 4 4 0 0 0-7.9 0 .75.75 0 0 1-1.482-.236A5.507 5.507 0 0 1 3.102 8.05 3.493 3.493 0 0 1 2 5.5ZM11 4a3.001 3.001 0 0 1 2.22 5.018 5.01 5.01 0 0 1 2.56 3.012.749.749 0 0 1-.885.954.752.752 0 0 1-.549-.514 3.507 3.507 0 0 0-2.522-2.372.75.75 0 0 1-.574-.73v-.352a.75.75 0 0 1 .416-.672A1.5 1.5 0 0 0 11 5.5.75.75 0 0 1 11 4Zm-5.5-.5a2 2 0 1 0-.001 3.999A2 2 0 0 0 5.5 3.5Z"
  const CARD_ICONS = [BOOK, QUESTION, PEOPLE, PLUS]

  const stops = []
  window.stopWelcome = () => {
    while (stops.length) stops.pop()()
  }

  window.renderWelcome = function renderWelcome(root, { onHide, hidden } = {}) {
    window.stopWelcome()
    let i = 0
    const rise = (node) => {
      node.style.setProperty("--i", String(i++))
      node.classList.add("ap-rise")
      return node
    }

    const intro = h(
      "header",
      { className: "rw-intro" },
      // Beta: its own Primer Label above the title, read before the heading and outside it.
      rise(
        h("span", { className: "Label Label--accent betalabel rw-betabadge", textContent: "Beta" }),
      ),
      rise(heading()),
      rise(h("span", { className: "rw-trace", ariaHidden: "true" })),
      rise(h("p", { className: "rw-lede", textContent: COPY.description })),
      rise(
        h(
          "p",
          { className: "rw-beta" },
          "Replica is in beta. Things may change or break, and your feedback shapes what we build next. ",
          // An inline link that opens the feedback dialog (the same one as Feedback in the sidebar).
          h("a", {
            href: "#feedback",
            className: "rw-betalink",
            textContent: "Send feedback",
            onclick: (e) => {
              e.preventDefault()
              document.getElementById("feedbackbtn")?.click()
            },
          }),
        ),
      ),
    )

    // The video card, as in Replica's Hub: a still from the Replica team's introduction with a play button. Pressing
    // play swaps in the YouTube player from youtube-nocookie.com (the same embed the Hub uses), so nothing loads from
    // YouTube until then. The link below still opens the video on YouTube.
    const play = h(
      "button",
      { type: "button", className: "rw-poster", ariaLabel: `Play: ${COPY.video.title}` },
      h("img", {
        className: "rw-posterimg",
        src: "media/welcome-frame.jpg",
        alt: "",
        width: 1280,
        height: 720,
        loading: "lazy",
        decoding: "async",
      }),
      h("span", { className: "rw-play", ariaHidden: "true" }, h("span", { className: "rw-orbit" })),
    )
    play.addEventListener("click", () => {
      const player = document.createElement("iframe")
      player.className = "rw-player"
      player.src = `https://www.youtube-nocookie.com/embed/${COPY.video.id}?autoplay=1&rel=0`
      player.title = COPY.video.title
      player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"
      player.allowFullscreen = true
      player.referrerPolicy = "strict-origin-when-cross-origin"
      play.replaceWith(player)
      player.focus()
    })
    const video = rise(
      h(
        "div",
        { className: "rw-card rw-media" },
        play,
        h(
          "span",
          { className: "rw-mediacopy" },
          h("h2", { className: "rw-cardhead", textContent: COPY.video.title }),
          h("p", { className: "rw-carddesc", textContent: COPY.video.description }),
          // The video shows the open-source base, not this build's customizations.
          h("p", {
            className: "rw-carddesc rw-basenote",
            textContent: "This video covers Replica's open-source base.",
          }),
        ),
      ),
    )

    const cards = h(
      "div",
      { className: "rw-cards" },
      ...COPY.cards.map((card, n) => {
        const link = h(
          "a",
          { className: "rw-card rw-action ap-emerge", href: card.href, style: `--i:${n}` },
          h("span", { className: "rw-actionicon" }, icon(CARD_ICONS[n])),
          h(
            "span",
            { className: "rw-actioncopy" },
            h(
              "h2",
              { className: "rw-cardhead" },
              card.title,
              card.external ? icon(EXTERNAL) : null,
            ),
            h("p", { className: "rw-carddesc", textContent: card.description }),
          ),
        )
        if (card.external) {
          link.target = "_blank"
          link.rel = "noopener noreferrer"
        }
        return link
      }),
    )

    const footer = hidden
      ? h("p", {
          className: "rw-hide rw-note",
          textContent:
            "Welcome is hidden from the sidebar. You're seeing it because you opened /welcome.",
        })
      : h(
          "div",
          { className: "rw-hide" },
          h("p", { textContent: COPY.hide.description }),
          h("button", {
            type: "button",
            className: "btn",
            textContent: COPY.hide.label,
            onclick: () => onHide?.(),
          }),
        )

    root.replaceChildren(
      h(
        "article",
        { className: "rw" },
        h("div", { className: "rw-top" }, intro, video),
        h(
          "section",
          { className: "rw-bandwrap", ariaLabel: "Get started" },
          h("div", { className: "rw-bottom" }, cards, footer),
        ),
      ),
    )
  }
})()

// "Getting started with <GitHub mark> Replica". The mark is the Octicons mark-github glyph (MIT); Replica is a GitHub
// team's open-source project. The heading's accessible name stays the plain sentence.
function heading() {
  const h1 = document.createElement("h1")
  h1.className = "rw-heading"
  h1.setAttribute("aria-label", "Getting started with GitHub Replica × Agents and Humans")
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("viewBox", "0 0 16 16")
  svg.setAttribute("aria-hidden", "true")
  svg.classList.add("rw-mark")
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
  path.setAttribute(
    "d",
    "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z",
  )
  svg.append(path)
  const partner = document.createElement("span")
  partner.className = "rw-partner"
  partner.textContent = "× Agents and Humans"
  h1.append("Getting started with", svg, "Replica", partner)
  return h1
}
