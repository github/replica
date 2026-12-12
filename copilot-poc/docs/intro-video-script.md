# Replica × Agents and Humans — introductory video

**Length:** about 4 minutes · **Voice:** calm, plain, one narrator · **Screen:** 1440×900, light theme, cursor visible
**Story:** a small nonprofit, Pactora, needs a CRM to keep donor follow-ups from slipping.

> **Production note (read before recording).** Everything in scenes 1–8 works on the live site today. In this proof
> of concept, **Create PR is switched off** (sign-in asks for no write access), and builds use sample code. Record
> scene 9 on GitHub with a real branch and pull request prepared by a developer, or label it on screen as
> "Coming next". Don't present a simulated merge as real.

---

## 1. Open — the sign-in page (0:00–0:15)

**On screen:** replica.agentsandhumans.ai/copilot. The ASCII field drifts on the right. Slow push-in on the heading.

**VO:** Most prototypes start with a blank page and a long wait. Replica starts with your team. Build and review
prototypes with GitHub Copilot, on your own Copilot seat, locally or in the cloud.

**On screen:** click **Sign in with GitHub**.

## 2. Welcome and connect (0:15–0:30)

**On screen:** Welcome page, then the connect sheet: *Cloud agent* selected, the check reads "Copilot is ready".

**VO:** Sign in with GitHub and Replica checks your Copilot plan. No servers to set up: the cloud agent runs for
you. Prefer your own machine? Pick the local agent and work in the Copilot app.

## 3. Choose a repository and a template (0:30–0:55)

**On screen:** repository menu, search "pactora", pick it. Then **Create**: the grid of grey wireframes. Hover
SaaS dashboard, then open **Issue tracker**.

**VO:** Pick the repository you're prototyping for. Then pick a starting point. Every template is a low-fidelity
layout, named after the Primer components that fill it, so you never start from a blank canvas. We're building a
donor CRM, so a list with a detail pane is a good start.

## 4. Lenses (0:55–1:20)

**On screen:** open the lens menu; the intro appears. Tick **Design** and **Content** next to Product. Click
**Edit lens files** for a second to show `product.md`, then come back.

**VO:** Lenses decide how Copilot reads your brief. Product asks who it's for and what success looks like. Design
checks layout, states and accessibility. Content checks the words. Each lens is a file your team owns and edits in
Customize.

## 5. The brief, with context (1:20–1:55)

**On screen:** type the brief:
*"A CRM dashboard for a nonprofit. Fundraising staff see follow-ups due, review a donor's history, record outreach,
then complete or reschedule the task."*
Then press **+** → **Files…** and attach `donor-notes.md`. Type `#` and pick the issue "Donors slip through the
cracks". Send.

**VO:** Describe what you need in plain words. Bring context along: a file of notes, an issue from the repository,
even another session. Copilot sees names and titles, never your code.

## 6. Copilot plans and asks (1:55–2:30)

**On screen:** the steps run: *Read memories*, *Check the brief* (Product, Design, Content). The plan appears with
clarifying questions as answer chips. Click **Use all recommended**.

**VO:** Copilot reads your team's memories and guardrails, then checks the brief through each lens. Where something
is unclear, it asks, and suggests an answer. When the scope is clear, Build it lights up.

## 7. Build it (2:30–2:55)

**On screen:** click **Build it**. "Design the first screen" runs; the preview becomes *Pactora*: Follow-ups,
metrics, a donor table with Overdue and Due today labels. Open **Changes** to show the diff.

**VO:** Copilot designs the first screen with real Primer components and realistic sample data, on its own branch.
The preview is the prototype; the code waits in Changes.

## 8. Polish and share (2:55–3:25)

**On screen:** **Pick & polish** → click the Status column → note "Show the overdue count in the tab". Then
**Share**: copy the view-only link, type two developers' usernames, click **Open an issue for them**.

**VO:** Point at anything to change it. When it's ready for eyes, share a view-only link to the canvas, and invite
developers straight from here: Replica opens an issue on GitHub that mentions them, with the link and the plan.

## 9. Pull request and merge (3:25–3:50)  — *see production note*

**On screen:** GitHub: the pull request from `copilot/0a7b6b35` into `main`, checks green, a reviewer's approval.
Click **Merge pull request** → **Confirm merge**. *(If recorded before Create PR ships, caption: "Coming next".)*

**VO:** Your developers review the pull request on GitHub like any other change. Checks pass, a reviewer approves,
and the prototype merges into the repository, ready to grow into the real thing.

## 10. Advanced features, quickly (3:50–4:10)

**On screen:** fast cuts, about two seconds each: Customize › Guardrails (the Primer accessibility rules) · Hooks ·
the Memories graph, zooming · full-screen preview · the conversation hidden · light and dark themes.

**VO:** Under the hood: guardrails from Primer's accessibility guides, hooks that run after every build, a team
memory Copilot learns from, and a full-screen canvas when you just want to look.

## 11. Close (4:10–4:20)

**On screen:** back to the sign-in page. Hold on the footer line.

**VO:** Replica. Build and review prototypes with your team.

**End card:** *Powered by GitHub Copilot · Replica is an open-source project from a GitHub team · enhanced by Agents and Humans*

---

### Before recording

- Use a test repository you can push to (scene 3), and prepare its issue (scene 5) and pull request (scene 9).
- Seed `donor-notes.md` with two or three lines of plausible notes, no real donor names.
- Sign in with an account that has Copilot; clear `localStorage` first so the lens intro appears in scene 4.
- Builds use sample data. Keep on-screen names fictional (Pactora, Mara Ellison and so on).
