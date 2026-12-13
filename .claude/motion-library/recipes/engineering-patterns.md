# Engineering Patterns

Use component-local refs and explicit cleanup. SSR must not depend on window or media queries during render; use CSS and effects. For GSAP use context/matchMedia and revert. For CSS transitions prefer named properties, not transition: all. For JS animations check reduced motion before starting and respond to changes. Avoid simultaneous writers to transform. Preserve a visual baseline if JS is unavailable.
