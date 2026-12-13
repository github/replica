# Source note

Captured 12-13 December 2026 from `~/copilot-poc` at commit a0cfc86, running locally. Base screens come from the Replica Hub Storybook (upstream commit 67b1583).

## Verified in the product
| In the film | What happened |
| --- | --- |
| Cloud connection | Connected. The plan, build and revision all ran in the cloud. |
| Local connection (0:31) | The replica-local connector was connected and returned a real plan in 9.8 s. A local **build** was not tested, and the film doesn't claim one. |
| Template, notes file, plan | Real. Copilot asked the overdue question itself. |
| Build it | Copilot designed the Pactora screen in 20.1 s. The wait is cut. |
| Share | A real view-only link and the real page it opens. |
| Pick & polish | A real revision in 8.7 s. Comparing the screen data before and after, the only value that changed is the tab count, 7 to 3. |
| "Continue in Copilot app" | The base project's own dialog, shown in Storybook. |

## Demo material, labelled on screen
- **Sample build / Sample data:** the donors are made up. The app's branch name and "+21 -3" change count are simulated.
- **Demo feedback:** the teammate's note was written for this film and drawn on top of the real shared page. No teammate sent it.
- 0:03-0:08 shows the finished screen early, as the idea the developer has in mind.

## Changed for the capture
- The share link showed a local address. Its host was changed to replica.agentsandhumans.ai.
- The app's background colour was held to green, and reduced motion was on.
- The capture used the project owner's GitHub sign-in, not a separate test account. The initials "NE" are visible.
- Cursor, outlines, underlines and crops were added in the edit.

## Sound
- Voice: ElevenLabs stock voice "Juan", model eleven_v4. Pauses were trimmed and the read sped up 3.5%.
- Music: generated with ElevenLabs Music v2.5. Sound effects: HyperFrames bundled set.
- No New York Times voice skill was installed, so the script uses the same qualities as house direction.
