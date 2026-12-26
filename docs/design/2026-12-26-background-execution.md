# Changing notes in the background

**Date:** 2026-12-26 · **Version:** 1.4.0 · **Checked with:** Logos 56.0.0.0242, macOS 27.3

1.3.0 changed notes by bringing Logos to the front and using the owner's mouse,
keyboard and clipboard. 1.4.0 makes the same changes while the owner keeps working
in another app. This page explains how, what was tried first, and what was seen.

## What 1.3.0 needed, and what replaced it

| 1.3.0 used | Because | 1.4.0 uses |
|---|---|---|
| Logos in front | Panels ignore keys and clicks otherwise | A message to Logos alone that its window is active. macOS keeps the real front app |
| The mouse pointer | The Notes panel is a web view whose buttons cannot be pressed through Accessibility | Click events sent to the Logos process only |
| The keyboard | Titles and passages were typed | Key events sent to the Logos process only |
| The clipboard | Note texts were pasted | The text is typed as Unicode, in pieces |
| No activity by the owner | Any movement could disturb a click | Not needed, as long as the owner is not in Logos |

## What was considered

| Approach | Result |
|---|---|
| A supported Logos interface for notes | None was found. `logos4:` links open a notebook or note, but do not change one |
| Accessibility only | Not enough. It reads everything, sets the focus and presses Logos's own buttons and menu items, but the buttons in the Notes panel offer no press action |
| Accessibility for reading, events to the Logos process for acting | **Chosen** |
| Writing to the databases, or imitating Logos's cloud requests | Rejected. Not supported, and nothing guarantees the data stays whole |
| A second login session or virtual Mac | Not needed. It would also need its own Logos sign-in |

## How a change is made

Plan, approval, journal and the check in the database are those of 1.3.0. Only the
helper that operates Logos has a second way of working, called its mode.

1. The notebook or note is opened with its link, without activating Logos.
2. Logos alone is told that it is active, and gets one click on its empty title bar,
   because the first click only makes a window accept keys.
3. The Notes panel gets the focus through Accessibility.
4. Clicks go to the Logos process with the window's number, the place in the window
   and the Command key. Without Command, macOS and Logos ignore a click in a window
   that is not in front. The place is set with `CGEventSetWindowLocation`, which
   CoreGraphics exports but Apple does not document.
5. Text is typed in pieces of at most 16 units. Logos turns a straight quote at the
   end of a piece into a curly one, so pieces end between letters.
6. Logos is told that it is no longer active.

### Safeguards

- Before every click and every piece of text, the helper asks macOS which app is
  really in front. If that is Logos, the owner is using it, and the helper stops.
- If nothing was changed yet, the change waits and then starts over with every check.
  If text was half typed, the result is unclear and the owner reviews it.
- Before every piece the cursor must still be in the right note.
- The mode is the owner's setting, and `background` unless they chose otherwise.
  Clients cannot see or set it. A failure never leads to the other mode.
- `activate` is refused in background mode, by the helper itself.

## Results

Done on 2026-12-26 on throwaway content, which is now in the Logos trash, with the
same plan, journal and database checks as a real request. A script answered the
approval for these notebooks only. A second program noted the front app, the
pointer and the clipboard the whole time. The owner was using the Mac.

| Check | Result |
|---|---|
| Create, rename and trash a notebook | Passed |
| Create a note on a passage, and one on nothing | Passed |
| Replace, move and trash a note | Passed |
| Batches of two and three changes | Passed |
| Greek, Hebrew, Chinese, joined emoji, quotes, dashes and list marks | Saved exactly |
| A note of 19,990 characters | Saved exactly, in 89 seconds |
| Front app | Never changed by the tool |
| Pointer | Never moved by the tool. The owner moved it during several runs |
| Clipboard | Not used in this mode. It changed twice in one run, in the same second, while the owner was working; in all later runs it did not change |
| Logos hidden or minimized | Passed. Logos comes back, directly behind the front window |
| The owner clicked in Logos after about 9,400 characters | Typing stopped at once. The note held exactly the first 9,446 characters, and the request asked for review |
| A step while Logos is in front | Refused, nothing changed |
| The installed 1.4.0 package, with a study of two notes approved in the real window | Passed. Both texts saved exactly |
| Any other note or notebook | None changed. Every change is compared with all of them |
| Tools of both servers | The same names, descriptions, parameters and instructions as 1.3.0 |
| Automated tests | 738 passed from a clean rebuild of the published tag |

### Installed ChatGPT Business acceptance

On 2026-12-26 the running Notes endpoint reported MCP version 1.4.0.
The owner approved one request from the Business connection. It created
one disposable note in `LMCP TEST 1.4.0` with a Romans 8:28 Reference
anchor. A fresh Business read returned the exact text, notebook and
anchor. The notebook went from two notes to three, retaining both
existing note IDs. The writer's before-and-after checks verified that
no unrelated record changed. The request finished and the journal had
no active or unresolved entries.

The write ran from 22:33:03 to 22:33:20 UTC. A separate 10 Hz macOS
observer recorded the same front application throughout, with Logos
never foregrounded and pointer movements during the write. The
observer recorded neither screen contents nor keystrokes. The release
artifact checks matched the rebuilt npm files and desktop extension
contents to the published tag. Cross-device sync was not tested.

### Not tested

- The foreground mode in Logos after these changes. Its code was kept, and shares
  parts that did change. Testing it would have taken over the owner's screen.
- Logos on another desktop or behind a full-screen app, and a locked Mac.
- Another version of Logos or macOS.

### Defect found

Replacing a long note was refused, because its first line had scrolled out of view.
Now its margin is clicked where it is visible. 1.3.0 has the same limit.
