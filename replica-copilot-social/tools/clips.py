"""The 20 vertical clips: one trailer, then one clip per capability, in lifecycle order.

Every screen is a 3840x2160 capture of the real copilot-poc frontend (1280x720 CSS at scale 3) answered with sample
data. Regions are CSS pixels on that 1280x720 screen: R(x, y, w) is the top-left corner and width of what the window
shows; the height follows the window's 1.6:1 shape. Times inside a shot (cursor, swaps, highlights) are seconds from
the shot's start. A beat lasts two bars (one in the trailer's montage); its shots split it evenly unless weighted.
"""


def R(x, y, w):
    return (x, y, w)


def S(img, a, b=None, w=1, cur=None, swap=None, hl=None, ease="sine.inOut"):
    return dict(img=img, a=a, b=b, w=w, cur=cur or [], swap=swap or [], hl=hl or [], ease=ease)


def C(to, at, d=0.55, frm=None, click=True):
    """Cursor: glide to `to` (CSS px) starting `at` seconds into the shot, click on arrival."""
    return dict(to=to, at=at, d=d, frm=frm, click=click)


def H(x, y, w, h, at=0.5, out=None):
    return (x, y, w, h, at, out)


def B(line, label, *shots, bars=2):
    return dict(line=line, label=label, shots=list(shots), bars=bars)


SD, SB, SX, SR, SF, NR = (
    "Sample data",
    "Sample build",
    "Sample diff",
    "Replayed from a real run",
    "Sample draft",
    "Not run in this demo",
)

CLIPS = [
    dict(
        id="01-trailer",
        title="From idea to pull request",
        stage="Lifecycle",
        drop=1,
        cta_bars=3,
        beats=[
            B(
                "From idea to pull request, with Copilot.",
                SD,
                S("sp-create", R(220, 70, 640), R(235, 90, 600)),
                S("c-built", R(515, 130, 740), R(530, 165, 660)),
            ),
            B("Start with a spec.", SF, S("sp-drafted", R(140, 300, 600), R(150, 315, 540)), bars=1),
            B("Read it through every lens.", SD, S("n-lens-dialog-4", R(320, 85, 640), R(330, 110, 580)), bars=1),
            B("Copilot asks first.", SR, S("c-plan-q", R(70, 215, 430), R(75, 250, 400)), bars=1),
            B("You decide.", SR, S("c-pick1", R(60, 225, 440), R(65, 235, 410), hl=[H(80, 266, 372, 42, 0.3)]), bars=1),
            B("It builds the screen.", SB, S("c-built", R(60, 150, 440), R(65, 165, 410)), bars=1),
            B("See every change.", SX, S("h-changes", R(505, 235, 470), R(515, 250, 430)), bars=1),
            B("Point at what to fix.", SB, S("h-typed", R(500, 170, 460), R(505, 185, 420)), bars=1),
            B("Fixed in place.", SB, S("tab-before", R(0, 0, 540), R(10, 8, 500), swap=[("tab-after", 0.75)]), bars=1),
            B("It remembers what you decided.", SD, S("mem-list", R(520, 250, 480), R(525, 265, 440)), bars=1),
            B("Your team's rules, built in.", SD, S("cu-guard", R(150, 240, 460), R(155, 255, 420)), bars=1),
            B("Ready for a pull request.", SX, S("h-changes-hover", R(880, 60, 400), R(900, 70, 360)), bars=1),
        ],
    ),
    dict(
        id="02-connect",
        title="Connect Copilot",
        stage="Start",
        drop=2,
        beats=[
            B("Copilot, on your own seat.", SD, S("co-hovercloud", R(280, 105, 720), R(290, 150, 640))),
            B("Cloud agent: nothing to install.", SD, S("co-hovercloud", R(290, 228, 380), R(296, 240, 350))),
            B("Or run it on your own machine.", SD, S("co-hoverlocal", R(640, 228, 380), R(646, 240, 350))),
            B(
                "Connected. Start prototyping.",
                SD,
                S("co-checks", R(285, 205, 700), R(300, 222, 640)),
                S("co-ready-hover", R(285, 140, 720), R(292, 150, 700), cur=[C((927, 445), 0.5, 0.8)]),
            ),
            B("Switch any time. Your work stays put.", SD, S("co-local-running", R(370, 140, 520), R(780, 180, 420))),
        ],
    ),
    dict(
        id="03-spec",
        title="Create a spec",
        stage="Create",
        drop=1,
        beats=[
            B(
                "Start with a spec, not a blank page.",
                SD,
                S("sp-create", R(220, 75, 620), R(235, 95, 560)),
                S("sp-menu", R(230, 200, 520), R(240, 215, 480), cur=[C((556, 452), 0.25, 0.75)]),
            ),
            B(
                "Copilot drafts every section from your notes.",
                SF,
                S(
                    "sp-empty",
                    R(770, 140, 510),
                    R(790, 150, 480),
                    cur=[C((1139, 216), 0.3, 0.7)],
                    swap=[("sp-drafting", 1.1)],
                ),
                S("sp-drafted", R(140, 320, 560), R(150, 335, 510)),
            ),
            B("Every section, ready to edit.", SF, S("sp-drafted-1", R(100, 60, 580), R(100, 300, 560))),
            B(
                "Prototype it straight from the spec.",
                SF,
                S("sp-proto-hover", R(860, 0, 420), R(880, 10, 390), cur=[C((1149, 76), 0.2, 0.7)]),
                S("sp-proto-steps", R(65, 90, 430), R(65, 300, 430)),
            ),
            B("Copilot plans from it, then asks.", SR, S("sp-proto-plan", R(60, 70, 440), R(65, 150, 420))),
        ],
    ),
    dict(
        id="04-templates",
        title="Team templates",
        stage="Create",
        drop=2,
        beats=[
            B("Never start from a blank canvas.", SD, S("c-gallery", R(215, 380, 540), R(225, 392, 500))),
            B(
                "Start from one of your team's templates.",
                SD,
                S("c-gallery-hover", R(780, 420, 380), R(800, 432, 340), cur=[C((975, 560), 1.4, 0.8)]),
            ),
            B("A low-fidelity starter opens beside the chat.", SD, S("c-template", R(120, 150, 900), R(150, 175, 820))),
            B("Describe what you need, in your words.", SD, S("c-typed", R(300, 445, 440), R(600, 445, 440))),
            B("Copilot checks the brief, then plans.", SR, S("c-steps", R(65, 90, 430), R(70, 100, 400))),
        ],
    ),
    dict(
        id="05-lenses",
        title="Lenses",
        stage="Create",
        drop=1,
        beats=[
            B("Your brief, through every lens.", SD, S("n-lens-menu", R(520, 290, 560), R(560, 300, 470))),
            B(
                "Product: who it's for, and what success looks like.",
                SD,
                S("n-lens-dialog-1", R(330, 195, 340), R(336, 202, 316)),
            ),
            B("Add Engineering, Design and Content.", SD, S("n-lens-dialog-4", R(320, 195, 650), R(330, 205, 610))),
            B("Each lens is a file your team can edit.", SD, S("n-lens-files", R(265, 245, 520), R(270, 255, 470))),
            B(
                "Copilot checks the brief through each lens.",
                SR,
                S("c-steps", R(65, 150, 430), R(70, 165, 400), hl=[H(100, 318, 380, 28, 0.9)]),
            ),
        ],
    ),
    dict(
        id="06-questions",
        title="Grounding questions",
        stage="Create",
        drop=2,
        beats=[
            B("Copilot asks before it builds.", SR, S("c-steps", R(65, 90, 430), R(70, 100, 400))),
            B("First it plans what it will build.", SR, S("c-plan-typing", R(65, 290, 430), R(70, 300, 400))),
            B("Then it asks what the brief left open.", SR, S("c-plan-q", R(70, 215, 430), R(70, 300, 430))),
            B(
                "Each question comes with a recommended answer.",
                SR,
                S("c-pick1", R(60, 210, 440), R(65, 222, 410), hl=[H(80, 266, 372, 42, 0.8)]),
            ),
            B("Your answers shape the build.", SR, S("b1", R(55, 95, 450), R(60, 105, 420))),
        ],
    ),
    dict(
        id="07-you-decide",
        title="You decide",
        stage="Create",
        drop=1,
        beats=[
            B("Copilot suggests. You decide.", SR, S("p1", R(60, 210, 440), R(65, 225, 410))),
            B(
                "Pick an answer, or write your own.",
                SR,
                S("c-pick1", R(60, 210, 440), R(65, 222, 410), hl=[H(80, 266, 372, 42, 0.8)]),
            ),
            B(
                "Nothing is sent without you.",
                SR,
                S("b1", R(55, 40, 450), R(60, 55, 420), cur=[C((276, 172), 1.4, 0.7)]),
            ),
            B("Your answers go in, in your words.", SR, S("c-reply", R(55, 140, 450), R(60, 150, 420))),
            B(
                "It's a guardrail your team controls.",
                SD,
                S("cu-guard-form", R(110, 300, 520), R(120, 315, 480), hl=[H(150, 362, 520, 48, 0.8)]),
            ),
        ],
    ),
    dict(
        id="08-build",
        title="Build it",
        stage="Build",
        drop=2,
        beats=[
            B(
                "From answers to a working screen.",
                SR,
                S("c-reply", R(45, 433, 460), R(50, 440, 440), cur=[C((440, 579), 1.6, 0.8)]),
            ),
            B("Built with your design system.", SB, S("c-building", R(55, 240, 450), R(60, 255, 420))),
            B("On a branch, with tests run.", SB, S("c-built", R(55, 140, 450), R(60, 155, 420))),
            B("The preview is the prototype.", SB, S("c-built", R(515, 130, 740), R(530, 165, 660))),
            B("Overdue first, just as you decided.", SB, S("c-built", R(800, 430, 460), R(810, 440, 440))),
        ],
    ),
    dict(
        id="09-changes",
        title="See the changes",
        stage="Build",
        drop=1,
        beats=[
            B("See every line it changed.", SX, S("h-changes", R(505, 230, 480), R(515, 245, 440))),
            B("Each revision, listed in order.", SX, S("h-changes", R(510, 130, 430), R(820, 130, 430))),
            B("Green is new. Red is gone.", SX, S("h-changes", R(505, 360, 470), R(515, 370, 430))),
            B(
                "Preview and code, one click apart.",
                SX,
                S("c-built", R(510, 30, 440), R(520, 40, 410), cur=[C((643, 85), 1.0, 0.7)], swap=[("h-changes", 1.8)]),
            ),
            B(
                "On Copilot's own branch, never main.",
                SX,
                S("h-changes", R(880, 0, 400), R(890, 0, 380), hl=[H(1108, 14, 152, 32, 0.8)]),
            ),
        ],
    ),
    dict(
        id="10-pick-polish",
        title="Pick & polish",
        stage="Polish",
        drop=2,
        beats=[
            B("Point at it. Say what should change.", SB, S("k0", R(500, 90, 620), R(520, 110, 560))),
            B(
                "Click any element to pick it.",
                SB,
                S("k0", R(500, 170, 460), R(505, 178, 440), cur=[C((590, 232), 0.9, 0.8)], swap=[("k2", 1.85)]),
            ),
            B("Write the change in plain words.", SB, S("h-typed", R(500, 170, 460), R(505, 180, 430))),
            B("Notes wait in Pick & polish.", SB, S("h-comments", R(870, 150, 400), R(875, 160, 380))),
            B(
                "Then fix them all at once.",
                SB,
                S("h-comments", R(870, 150, 400), R(880, 160, 370), cur=[C((1153, 235), 1.2, 0.8)]),
            ),
        ],
    ),
    dict(
        id="11-fix-all",
        title="Fix all",
        stage="Polish",
        drop=1,
        beats=[
            B(
                "Fix every note in one go.",
                SB,
                S("h-comments", R(870, 150, 400), R(880, 160, 370), cur=[C((1153, 235), 0.6, 0.7)], swap=[("h-fixing", 1.4)]),
            ),
            B("Copilot works through each note.", SB, S("h-fixing", R(80, 250, 440), R(85, 262, 410))),
            B("The screen updates in place.", SB, S("tab-before", R(0, 0, 540), R(10, 8, 500), swap=[("tab-after", 1.6)])),
            B("Check it, then mark it resolved.", SB, S("h-resolved", R(870, 150, 400), R(870, 240, 400))),
            B("More changes, or ready for a PR.", SB, S("f3", R(55, 445, 450), R(60, 452, 430))),
        ],
    ),
    dict(
        id="12-suggest-memories",
        title="Suggest memories",
        stage="Remember",
        drop=2,
        beats=[
            B(
                "Keep what you decided for next time.",
                SD,
                S("f3", R(55, 300, 450), R(60, 310, 420), hl=[H(66, 376, 424, 86, 0.9)]),
            ),
            B("Copilot suggests. Nothing saves without you.", SD, S("mem-confirm", R(370, 240, 540), R(380, 250, 510))),
            B("Review each suggestion.", SD, S("mem-list", R(520, 250, 480), R(525, 262, 450))),
            B(
                "Save the ones that hold.",
                SD,
                S("mem-save-hover", R(520, 250, 480), R(525, 260, 450), cur=[C((597, 365), 0.7, 0.8)], swap=[("mem-saved", 1.7)]),
            ),
            B("Copilot reads them before it plans.", SD, S("n-memories", R(280, 75, 620), R(580, 285, 330))),
        ],
    ),
    dict(
        id="13-memory-graph",
        title="Memory graph",
        stage="Remember",
        drop=1,
        beats=[
            B("Your team's decisions, in one graph.", SD, S("n-memgraph", R(260, 230, 600), R(360, 320, 460))),
            B("Every memory links to where it came from.", SD, S("n-memgraph", R(395, 320, 380), R(405, 330, 350))),
            B("Each one shows its source.", SD, S("mem-saved", R(505, 445, 440), R(510, 450, 420))),
            B("Keep it, edit it, or forget it.", SD, S("mem-saved", R(505, 470, 400), R(510, 470, 390), hl=[H(540, 598, 240, 24, 0.9)])),
            B(
                "Loaded before every brief.",
                SR,
                S("c-steps", R(65, 150, 430), R(70, 160, 400), hl=[H(100, 252, 380, 26, 0.9)]),
            ),
        ],
    ),
    dict(
        id="14-learnings",
        title="Learnings",
        stage="Remember",
        drop=2,
        beats=[
            B("Copilot learns what your team keeps asking for.", SD, S("ln-page", R(130, 20, 640), R(140, 40, 580))),
            B(
                "You choose when it looks.",
                SD,
                S("ln-page", R(860, 0, 420), R(865, 0, 410), cur=[C((1135, 44), 0.25, 0.6)]),
                S("ln-confirm", R(370, 240, 540), R(380, 250, 510), cur=[C((812, 421), 0.2, 0.6)]),
            ),
            B(
                "It reads your recent requests.",
                SD,
                S("ln-reading", R(130, 125, 520), R(135, 133, 500)),
                S("ln-suggested", R(135, 133, 500), R(140, 140, 480)),
            ),
            B("Then it suggests guidance.", SD, S("ln-list", R(130, 270, 560), R(140, 280, 520))),
            B(
                "Accept it, and it shapes every plan.",
                SD,
                S("ln-list-hover", R(640, 240, 560), R(660, 250, 520), cur=[C((1047, 304), 0.2, 0.6)]),
                S("ln-list-accepted", R(140, 320, 640), R(400, 420, 480)),
            ),
        ],
    ),
    dict(
        id="15-guardrails",
        title="Guardrails",
        stage="Customize",
        drop=1,
        beats=[
            B("Your team's rules, in every build.", SD, S("cu-guard", R(150, 235, 470), R(155, 248, 430))),
            B("Design system and accessibility, built in.", SD, S("cu-guard", R(150, 250, 420), R(155, 258, 400))),
            B(
                "Switch a rule off, or back on.",
                SD,
                S(
                    "cu-guard",
                    R(150, 300, 420),
                    R(155, 305, 400),
                    cur=[C((178, 352), 0.4, 0.6), C((178, 352), 2.2, 0.3)],
                    swap=[("cu-guard-off", 1.0), ("cu-guard-on", 2.5)],
                ),
            ),
            B(
                "Add your own, in plain words.",
                SD,
                S("cu-guard-form", R(105, 390, 570), R(110, 395, 560), swap=[("cu-guard-typed", 1.2)]),
            ),
            B(
                "It applies from the next brief.",
                SD,
                S("cu-guard-added", R(110, 378, 570), R(115, 385, 560), hl=[H(150, 432, 500, 64, 0.8)]),
            ),
        ],
    ),
    dict(
        id="16-skills",
        title="Skills",
        stage="Customize",
        drop=2,
        beats=[
            B("Commands your whole team can use.", SD, S("cu-skills", R(150, 235, 470), R(155, 245, 430))),
            B("Scenario controls, in one command.", SD, S("cu-skills", R(150, 245, 400), R(155, 250, 390))),
            B("Or two directions, side by side.", SD, S("cu-skills", R(150, 300, 400), R(155, 305, 390))),
            B(
                "Write a new one in a sentence.",
                SD,
                S("cu-skill-form", R(120, 395, 620), R(125, 400, 610), swap=[("cu-skill-typed", 1.2)]),
            ),
            B(
                "Copilot can pick one when it fits.",
                SD,
                S("cu-skill-added", R(120, 395, 620), R(125, 400, 610), hl=[H(150, 460, 460, 58, 0.8)]),
            ),
        ],
    ),
    dict(
        id="17-hooks",
        title="Hooks",
        stage="Customize",
        drop=1,
        beats=[
            B("Checks that run themselves.", SD, S("cu-hooks", R(150, 200, 480), R(155, 210, 440))),
            B("An accessibility check after every build.", SD, S("cu-hooks", R(150, 205, 420), R(155, 210, 400))),
            B("Your team's decisions, read before the brief.", SD, S("cu-hooks", R(150, 290, 420), R(155, 295, 400))),
            B(
                "They show up as steps in the chat.",
                SB,
                S("c-built", R(55, 140, 450), R(60, 150, 420), hl=[H(80, 332, 400, 28, 0.8)]),
            ),
            B(
                "Add your own hook.",
                SD,
                S("cu-hook-typed", R(130, 408, 500), R(135, 410, 490)),
                S("cu-hook-added", R(130, 380, 500), R(135, 385, 480), hl=[H(150, 463, 470, 64, 0.5)]),
            ),
        ],
    ),
    dict(
        id="18-share",
        title="Share with developers",
        stage="Ship",
        drop=2,
        beats=[
            B(
                "Share the prototype, not a slide deck.",
                SB,
                S("s0", R(780, 0, 500), R(790, 0, 480), cur=[C((1051, 29), 1.5, 0.8)], swap=[("s3", 2.5)]),
            ),
            B("A view-only link to the prototype.", SB, S("s3", R(355, 150, 580), R(365, 205, 460))),
            B(
                "Anyone with the link can open it.",
                SB,
                S("s3", R(360, 200, 560), R(370, 210, 530), hl=[H(372, 302, 500, 28, 0.8)]),
            ),
            B(
                "Or invite developers on GitHub.",
                SB,
                S("s3", R(363, 240, 500), R(368, 250, 480), cur=[C((442, 473), 1.2, 0.7)]),
            ),
            B("View-only, with sample data only.", SB, S("c-built", R(515, 130, 740), R(530, 165, 660))),
        ],
    ),
    dict(
        id="19-create-pr",
        title="Create PR",
        stage="Ship",
        drop=1,
        pr_card=(2, 4),
        beats=[
            B(
                "Ready for a pull request.",
                SB,
                S("f3", R(55, 445, 450), R(60, 452, 430), cur=[C((431, 564), 1.4, 0.8)]),
            ),
            B("Create PR waits in Changes.", SX, S("h-changes-hover", R(880, 60, 400), R(890, 70, 370))),
            B("It carries the brief, the screen and the decisions.", NR, S("h-changes-hover", R(880, 60, 400), R(890, 70, 370))),
            B("Review it there. Merging is up to the maintainers.", NR, S("h-changes-hover", R(890, 70, 370), R(895, 75, 360))),
            B(
                "Made from a spec? The spec comes too.",
                SD,
                S("sp-list", R(130, 35, 650), R(135, 50, 600), hl=[H(140, 82, 630, 62, 0.9)]),
            ),
        ],
    ),
    dict(
        id="20-agent-access",
        title="Agent access (MCP)",
        stage="Agents",
        drop=2,
        beats=[
            B("Bring your own agent.", SD, S("mcp-page", R(410, 35, 640), R(420, 50, 590))),
            B("Claude Code, Codex, Kiro, or any MCP agent.", SD, S("mcp-tab-0-claude-code", R(410, 180, 520), R(415, 190, 490))),
            B("One token per agent. Revoke any time.", SD, S("mcp-page", R(410, 320, 460), R(415, 330, 440))),
            B(
                "Your agent brings the brief.",
                SD,
                S("mcp-session-top", R(75, 85, 430), R(80, 92, 410), hl=[H(436, 104, 58, 72, 0.9)]),
            ),
            B("GitHub Copilot does the work.", SR, S("mcp-session", R(55, 100, 450), R(60, 110, 420))),
        ],
    ),
]

# What Create PR adds, as the film's card shows it (from copilot-poc's Create PR: brief, screen, decisions).
PR_CARD = dict(
    head="What Create PR adds",
    rows=[
        ("Brief", "README.md", "What you asked for, in your words"),
        ("Prototype", "screen.json", "The designed screen, with a view-only link"),
        ("Decisions", "README.md", "Copilot's plan: will build, won't touch"),
    ],
)
