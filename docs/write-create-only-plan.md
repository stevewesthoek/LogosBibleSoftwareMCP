# Logos MCP create-only upgrade plan

> **Historical.** This describes the prototype before version 1.3.0. For the current tool, see [Reading and changing your Logos notes](notes-guide.md).

## Decision

**Gate B: PASS on 2026-12-26.** One note was created through the explicit
Reference row, in the intended notebook, with one Romans 8:28 Reference
anchor and the exact approved body. It survived a Logos restart, and no other
note changed. See [Gate B result](#gate-b-result).

**B2: PASS on 2026-12-26.** One `AXPress` on the main New note button created
an equivalent anchored note. This gives automated creation a usable semantic
action under strict preconditions. See [B2 result](#b2-result). Two creations
do not establish reliability, and no production write capability is approved.

The account owner has declared an individual exemption from Logos covering
MCP reading and writing, so the general restriction on unofficial MCPs is
no longer treated as a blocker. See [authorization
status](#authorization-status) and [Gate A status](#gate-a-status). This plan
grants no execution or implementation authority.

## Live qualification result

Gate A remains blocked. An observation-only native Accessibility snapshot
of the existing Logos Free Edition window showed a Notes control labeled
`New note` with an unknown role and no listed secondary action. It did
not establish an enabled semantic creation action. Separate guide panels
also exposed `Add note` labels, so global label matching is ambiguous.

The Documents outline showed selectable notebook rows. The Notes subtree
did not expose a selected disposable notebook or show that any Documents
selection determines where the Notes creation control writes. An exact
destination, its empty baseline, and the Reference anchor route therefore
remain unverified. Snapshot indices are transient and are not selectors.

No controls were clicked, no text was entered, and no note or notebook was
changed. This observation does not establish that the controls are absent
from Logos or that the underlying Accessibility API cannot expose more.

For the next low-cost qualification pass, have the owner identify an
existing empty disposable notebook and leave it selected in Notes. Inspect
that state for the notebook identity, destination binding, and scoped
creation action without invoking creation. If evidence remains insufficient,
record the precise missing signal. A higher-reasoning model cannot resolve
an unobserved UI binding. Defer independent review until there is concrete
new evidence or a design decision that warrants it.

## Follow-up with the Disposable notebook selected

The Notes accessibility subtree explicitly showed `Notebook: Disposable (1
result)`, a notebook button labeled `Disposable 1 note`, and an editor
notebook control labeled `Disposable` next to `Set Notebook`. This confirms
the view filter and the displayed editor's notebook assignment. The app
reported one note, so the empty-notebook prerequisite was not met in the
observed state. No note content was inspected.

The separate `New note` control still had an unknown role and no listed
secondary action in the returned tree. Neither the filter nor the current
editor's assignment establishes the destination of a new note before
invocation. A supported creation action, exact creation destination, and
Reference-anchor route remain unverified. Gate A remains blocked. No
interaction was sent to Logos during this follow-up.

## Vendor-documented destination rule

The [Logos Notes Tool guide](https://support.logos.com/hc/en-us/articles/360017978372-Record-Your-Insights-Using-Notes)
documents selecting a notebook in Notes and invoking that panel's New note
control to create a note in that notebook. Combined with the observed single
Disposable notebook filter, this establishes Disposable as the expected
destination for the documented workflow. It is not a runtime readback of
the pending creation target or proof of the control's Accessibility action.

The same guide describes plain New note as creating an unanchored note.
A Scripture Reference therefore needs a separately verified route. The
guide also describes a context-menu creation route that names the target
notebook explicitly. Treat that as a candidate for later read-only menu
inspection. Opening a menu and invoking its notebook creation item are
distinct steps, and the latter requires approval.

Gate A remains blocked for automated creation: the snapshot exposed no
usable semantic action for the control, Logos reported one existing note in
Disposable, and the Reference route is unverified. No action was sent to
Logos in this documentation check.

## Live context-menu inspection attempt

The Logos window showed the Disposable notebook selected with one result
and a Bible resource open beside it. Native computer use could capture the
window and read its Accessibility tree. The right-click to open the Bible
context menu failed with `noWindowsAvailable`. After confirming the window
still responded to Accessibility reads, a retry returned the same error.
The menu did not open, so simultaneous visibility of the Scripture Reference
and the exact notebook was not verified. No creation command was invoked
and no notes were changed.

For the next read-only check, the owner can open the Bible context menu
and select the Reference context on the left if available. Inspect whether
the Add note section names Disposable in that same state. Leave the
notebook creation command untouched. The documented menu route remains a
candidate; the live destination and anchor pairing remains unverified.

## Read-only inspection after the owner opened the context menu

The owner reported opening the Bible context menu for Romans 8:28,
selecting **Reference**, and seeing **Disposable** in the **Add note**
submenu. That is user-observed evidence of a menu route with the intended
anchor and named destination.

During the native inspection, the window image confirmed the Bible was
positioned at Romans 8:28 and that the Notes panel showed Disposable with
one result. The captured image did not include the context menu. The
window Accessibility tree likewise did not expose a menu-scoped Reference
item, an Add note parent, or a Disposable destination child. Other Notes,
Documents and guide labels are separate and do not identify the menu
command. The inspection cannot distinguish a dismissed popup from a
popup omitted by the window capture or tree scope.

| Target | Native Accessibility finding |
|---|---|
| Reference, Romans 8:28 | Reference item, selected state and role not observed. Passage only confirmed visually in the underlying Bible panel. |
| Add note | No context-menu element isolated. Other Add note labels are unrelated. |
| Disposable destination | Notebook visible outside the menu. No submenu item or parent relationship observed. |
| Roles, identifiers, actions | No menu-specific roles, identifiers, enabled state or supported actions captured for these targets. |

Coordinate-free targeting remains unverified. Next, inspect Logos at the
application accessibility scope while the popup is visibly open and the
app remains foregrounded, using macOS Accessibility Inspector if the
current window reader omits it. Use only its inspection functions and do
not perform any action. Record the selected Reference context, exact verse,
and the role, identifier if present, parent path, enabled state and exposed
actions of the Disposable item. Repeat discovery after reopening the menu
to check that the scoped selector resolves uniquely without coordinates.
An identifier is useful but not required if the semantic parent path and
label are stable and unambiguous. If the popup is visible but absent at
application scope, record that limitation and keep automated creation
blocked.

The notebook still contains one existing test note and does not meet the
empty-baseline prerequisite. No menu command was invoked and no notes or
settings were changed during inspection.

## Native Inspector and application-scope investigation

**Result: partial pass for identifying Reference. Gate A remains open.**

Xcode 27.3 (27C47) opened to its welcome window. Accessibility Inspector
opened directly from
`/Applications/Xcode.app/Contents/Applications/Accessibility Inspector.app`.
The running Logos binary was `/Applications/Logos.app/Contents/MacOS/Logos`,
bundle ID `com.logos.desktop.logos`.

### Inspector evidence

Inspector opened with a retained Logos target. Its Advanced and Hierarchy
panes displayed this redacted record:

```text
Logos (application) [OurApplication]
  (window) [PopupWindow]
    (scroll area) [GradientScrollView]
      Reference Romans 8:28 (text) [SmartTextPanel]
      Selection [verse body omitted] (text) [SmartTextPanel]

Reference element
  AXRole: AXStaticText
  AXValue: Reference Romans 8:28
  Label / Title / Identifier: None
  Keyboard Focused: false
```

This confirms that Inspector rendered a record of the Reference label as
a distinct element from Selection, under a separate popup window. It does
not prove current Reference selection, freshness of the retained target,
or an identifier or action for the notebook command. Navigating Inspector's
own popup parent link did not refresh the displayed target or expose an
Add note parent or Disposable child. The Inspector controls' own IDs
are not Logos element identifiers. No screenshot was added to Git
because the Logos window image contains unrelated study content; the
transcript above retains the relevant hierarchy and attribute evidence.

### Methods and results

| Method | Actual observation |
|---|---|
| Native computer use, Logos window scope | `getAXState` and window capture worked, but did not show a live transient Bible popup. Coordinate right-click returned `noWindowsAvailable`, including after Raise and after choosing the existing window in the native Window menu. Finder path navigation to the installed app and Open also did not recover right-click. |
| Keyboard fallback | The tool rejected uppercase `Shift` syntax. With `shift+F10` accepted, the resulting window tree showed no identifiable Bible popup. There was no independently verifiable target selection from this route. |
| Native app menu | Opening the Window menu exposed menu items and actions, including the existing window item. This is a useful control showing that native menus can be exposed. It does not characterize Logos's custom Bible popup. |
| Swift public AX diagnostic | Ran an ephemeral `/usr/bin/swift - <Logos PID>` probe with `AXUIElementCreateApplication`, `AXUIElementCreateSystemWide`, attribute reads and action-name enumeration. The command process reported AX trust. Logos yielded zero enumerated `AXWindows` in the sampled state, and traversal reached the menu bar and its menus. The system-wide focused-app read returned `-25204`. The probe sent no AX actions. |
| Swift focus, capture and notifications | `NSWorkspace` reported Codex foreground. Screen capture preflight returned true for the command process, but CoreGraphics enumerated no on-screen window owned by the Logos PID in that sample. `AXObserverCreate` and registrations for `AXWindowCreated`, `AXFocusedWindowChanged`, `AXFocusedUIElementChanged` and `AXMenuOpened` succeeded. No live event capture was verified; successful registration does not prove that the Logos popup emits those events. |
| System Events | A read-only `/usr/bin/osascript` query matched the Logos bundle ID and returned `frontmost=false`, `windows=0`. It provided no additional popup elements. |

These observations support checking the separate popup at application
scope rather than scanning only the main window. The tests did not
establish whether a live popup was omitted by a particular capture or
had already been dismissed. There is no evidence that Logos lacks
Accessibility support for the notebook item, and no evidence that it
exposes a usable action for it.

### Reproducibility and next test

Zero independent full captures of Reference → Add note → Disposable
succeeded in this pass. The retained Inspector Reference record is partial
evidence. The three-reopen and window-movement checks were not run because
there was no reproducible first capture. The existing test note in
Disposable was preserved, so the empty-notebook prerequisite remains unmet.

Use an already-authorized foreground Logos session for a paired live
observation. Run a read-only application-scope AX observer with its
run loop active before opening the Bible context menu. Keep the menu
visible while inspecting the popup hierarchy and focused element.
Read the selected Reference value, Add note ancestry, and the exact
Disposable element's role, identifier if present, enabled state, and
action names. If notification delivery is absent, sample the application
AX tree while the popup is visible. Verify the selector in three fresh
openings, with one after an ordinary window move or resize. Use visual
capture to corroborate the same popup state; never invoke the destination.
If only the visual route is available, keep it as supervised evidence and
leave automated creation blocked.

No notes, notebooks, settings, permissions, databases, or MCP profiles
were changed. No Gate B action was taken.

## Single-display retest with a background observer

**Result: partial pass for desktop access; Gate A remains open.**

- `system_profiler SPDisplaysDataType` and `NSScreen.screens` reported one
  active main display, ID 2, at 3360 × 1890 logical points (6720 × 3780
  reported physical resolution). The console user was Office.
  CoreGraphics enumerated on-screen Logos, Xcode, Accessibility Inspector
  and ChatGPT windows on that display. The Logos process was PID 15516.
- Native window capture and the main-window Accessibility tree worked.
  The Bible location field displayed Romans 8:28, though the rendered
  viewport above it in the chapter was not proof that the right-click
  hit verse 28. Disposable showed one note.
- Native right-click calls returned without the earlier
  `noWindowsAvailable` error, but yielded no identifiable popup in the
  resulting AX reads. Scrolling and a Control-click also did not establish
  a live Reference context. A successful input call is not a popup receipt.
- Started temporary, bounded Swift diagnostics with `swiftc` from the
  command session before using `/usr/bin/open -a /Applications/Logos.app`.
  The observer independently recorded the foreground change from Codex
  to Logos and continued sampling with Logos foregrounded. It used
  `AXUIElementCreateApplication`, system-wide focused window/element
  queries restricted to the Logos PID, bounded child traversal, and
  an active run loop. It logged only target labels and AX metadata.
- App-level enumeration returned seven AX windows before and after the
  foreground change, versus zero in the earlier command-session sample.
  The observer received focus-change notifications during the input
  attempts. It did not capture a menu-open notification or the complete
  popup hierarchy. Registration success alone is not evidence that the
  Bible popup emits menu events.
- The observed Disposable elements were main-window AXButton/AXStaticText
  entries with no identifier or listed action in the captured samples,
  not a child of a live Add note menu. There was no live Reference
  selection, Add note ancestry or uniquely resolved Disposable command.

The display change coincided with restored window enumeration and accepted
pointer input. Several session conditions changed, so the data does not
establish multiple displays as the sole cause. The observer saw Logos
remain foregrounded in its samples, but no paired visible popup was
captured. The experiment cannot distinguish an input that never opened the
popup from one that briefly opened or was omitted from Accessibility.

**Reproducibility:** zero complete passes. Three reopened menus and a
move/resize test were not reached. The observer was stopped and no
diagnostic process was left running. No diagnostic source or raw desktop
capture was added to the repo. No notes, notebooks, settings, permissions,
databases or MCP profiles were changed.

**Next test:** keep the same read-only observer running, bring Logos
forward via Launch Services, visually locate verse 28 itself in the
rendered Bible pane, and pair a confirmed open popup with a simultaneous
application-scope AX sample. Capture the selected Reference state and
the enabled Disposable item's exact hierarchy and actions before closing
it. If native input cannot produce a visible popup, a manual opener paired
with the background observer isolates input delivery from AX exposure.
Run the three-opening and moved-window checks only after one full capture.
Keep Gate B blocked, including because Disposable still contains one note.

## Paired visual and AX verification

**Result: partial pass for popup capture and event correlation. Gate A
remains open for the exact Reference and notebook route.**

Reused the temporary background Swift observer with Logos foregrounded.
Minimized the Inspector overlay, used a native Bible scrollbar page
increment, and visually verified that the rendered verse 28 was in the
Romans 8 pane. Used native right-click and non-activating regional
`screencapture -x -R…` from the command session. A first capture showed
a stale Selection context for Romans 8:9. After Escape and another
click/right-click attempt, the visual capture at 11:28:15 UTC showed an
open **Selection** popup for a word. It offered Copy, Search and Send to
Proclaim. It did not show Reference Romans 8:28, Add note, or Disposable.
That capture is evidence of a live popup, not a hit on the intended
verse or permission to act on an item.

At the same timestamp the observer logged `AXWindowCreated` with
`foreground=com.logos.desktop.logos`, eight AX windows and 1,400
elements. The window count was already eight in an earlier sample, and
the walker reached its cap. It exposed no matching Reference or Add
note labels. No `AXMenuOpened` callback was observed. This correlation
does not identify the event's source as the notebook command, and
capped traversal cannot prove absence. A later read-only Swift
`AXUIElementCopyElementAtPosition` probe at prior popup positions returned
underlying Logos AXScrollArea and AXTextArea paths. Since that probe was
not paired with a fresh visible popup, it cannot establish that the
live popup is omitted by AX. Screenshots were kept out of the repo
because they include unrelated study content.

The current blocker is reliable opening and selection of the **intended**
context. The automation can open a Logos popup in this environment,
and a foreground-free visual capture can corroborate an AX event.
But input targeting still yielded Selection rather than the specified
Scripture Reference. The target item's role, identifier, enabled state,
actions and unique selector remain unknown. No valid full opening was
captured, so three independent passes and the moved-window check were
not reached.

Next, ground the right-click using a verified mapping from display
points to the Logos window and visually confirm the popup's exact
Reference Romans 8:28 label before touching navigation. Record event
element metadata and prioritize traversal from the event or the popup
root instead of allowing the main window to exhaust the sampling budget.
Pair that with the same cropped display capture while Reference is
selected, then inspect the named Disposable descendant without invoking
it. A visual fallback may support supervised confirmation if it can
reliably show the exact anchor and notebook in one frame, but this pass
does not establish that reliability or authorize a write.

No creation action was invoked. Disposable still showed one note.
No notes, notebooks, databases, permissions, persistent settings, or
MCP profiles were changed. Temporary observation processes were stopped.
No Gate B action was taken.

## Targeted Reference qualification

**Outcome D: blocked by exact context input.** Partial progress was made
on targeted AX inspection. Gate A remains open.

The regional screen capture used a 2× raster-to-display-point scale. With
the crop origin at (2190, 1210) display points, rendered verse 28 began
around raster (112, 283), or display point (2246, 1352). The native Logos
window bounds previously reported an origin near (1248, 439), which
suggested window-local input near (998, 913) at the verse number. That
mapping was provisional: the attempted input around that location and
within the rendered verse area produced a word Selection popup, and an
Escape retry did not reliably dismiss it in the visual capture. A point
conversion calculation alone does not establish that the tool delivered
the click to the intended Bible text or discarded the previous selection.

The background probe was changed to prioritize the actual
`AXWindowCreated` event element (or its containing AX window for focus
events). It logged one AXWindow at 11:31:50 UTC. The event-root walk
visited 18 elements, exhausted its queue, hit no depth limit, and recorded
no child-read errors. This was a substantially narrower traversal than
the previous 1,400-element app walk. The paired visual capture showed
Selection, with Copy, Search and Send to Proclaim, and no Reference,
Add note or Disposable. The complete walk of that event subtree yielded
none of the target labels. No claim follows about exposure of the
**Reference** popup because it was never captured in the desired state.

A read-only system-wide point hit test at two positions within the
captured popup region returned the underlying Logos standard-window
AXScrollArea and AXTextArea paths. Capture and hit test were separate
observations, so this is not proof of an Accessibility omission. Neither
method established a selected Reference, an Add note parent, a Disposable
command, or its role, identifier, enabled state and actions. Ordinary
notebook matches were excluded.

Zero complete openings were verified. No moved-window retest was reached.
The visual check did distinguish the wrong Selection state and prevented
advancement. It has not demonstrated repeatable recognition of the full
intended anchor and notebook route, so it remains a supervised fallback
candidate, not a basis for automation.

Minimal unblocker: with the background event-root observer already
running, have the owner open the context menu on Romans 8:28, select
Reference and expose Add note → Disposable, then leave that state open
without selecting the destination. Capture the menu and targeted AX
subtree together from the background session. This isolates opening and
selection from inspection. If fully identified, repeat on three fresh
openings, one after moving or resizing the window. Any later creation
requires separate authorization and an empty disposable baseline.

No creation action was invoked. Disposable's existing test note was
preserved. The temporary diagnostics were stopped. No implementation
or Gate B work was performed.

## Human-assisted Reference qualification

**BLOCKED. No live Reference popup was captured during the assisted run.**

The background Swift probe reported Accessibility trust and successfully
registered for `AXWindowCreated`, `AXMenuOpened`,
`AXFocusedUIElementChanged` and `AXFocusedWindowChanged`. After the readiness
notice, it listened for the remainder of its 150-second runtime. The probe
was configured to walk popup event elements and their descendants, report
target labels with roles, identifiers, selected and enabled states and
supported actions, and capture only the popup bounds while Logos was
foregrounded. No autonomous Logos input was sent.

The log contains no callbacks and the capture directory contains no images.
One independent foreground check during the run showed Codex. There is no
paired visual evidence that the owner-opened Reference popup was displayed
in the capture window. No Reference hierarchy was walked, so traversal
completeness cannot be evaluated. This run cannot establish whether the
live popup or its Disposable command is exposed through Accessibility.

The active Reference state, Add note ancestry, command identity and actions
remain unverified. Zero complete openings were recorded, so the repeat
openings and moved-window test were not reached. The run supplied no new
basis for autonomous input targeting or a visual selector.

For a coordinated retry, first confirm the owner is ready to act, then
start the observer and have the owner hold the exact menu open. Pair the AX
samples with a tightly cropped visual capture whose trigger is independent
of popup callbacks, so the visible menu can be established even if Logos
emits no event. Prefer a unique, enabled semantic command if the actual
Reference subtree establishes one across all three openings. Otherwise,
consider only supervised visual confirmation with an exact anchor and
destination in the same frame and a stop on ambiguity.

The probe exited normally. No creation command was invoked and the
existing Disposable test note was left alone. The empty-notebook
prerequisite remains unmet.

## Independent visual capture and AX polling

**BLOCKED, outcome D.** The independent recorders worked. No verified
opening of the exact Reference popup occurred within their captured region
and observation window. The available evidence cannot establish whether
the Disposable command is exposed through Accessibility.

- Visual: a separate process saved 36 initial crops and 264 wider crops,
  about one per second. The wider crop covered the rendered verse 28 and
  the neighboring area where the earlier Selection popup appeared.
  At 11:41:53 UTC the wider crop showed the Bible text with no popup.
  Its 12 distinct frame files showed no visible menu change in the crop.
  The recorder only started captures with Logos foregrounded. Logos
  remained foregrounded across the capture checks until an independent
  foreground transition was recorded during the final frame at 11:46:17.
- Direct AX: a separate timer polled the application role, windows and
  focus, then walked nonstandard windows while Logos was foregrounded.
  The sample paired with the 11:41:53 frame showed seven windows,
  six nonstandard candidates and AXGroup focus. Foreground walks exhausted
  their queues with one or two nodes per candidate and no child-read or
  depth-limit errors. These are complete walks of the sampled subtrees.
  They do not establish completeness for a live Reference popup.
- Events: four registrations succeeded. No callbacks were logged during
  the foreground inspection. Both independent recorders produced results
  without callbacks, so the capture pipeline does not need notifications.
  Their behavior during the exact Reference interaction remains unknown.

A readiness notice was sent after both recorders produced evidence. The
run did not establish that the exact manual interaction took place inside
the crop and capture window. No selected Reference Romans 8:28,
Add note hierarchy or Disposable command was verified. The command's
role, identifier, enabled state, supported actions and unique selector
remain unknown. Zero complete openings were recorded, so the repeat
openings and moved-window test were not reached.

The concrete next qualification, if coordinated live, is one owner-opened
popup with the crop positioned to include both menu columns and direct AX
polling already active. Confirm the capture time before the owner switches
apps. Use the paired evidence to decide between a unique enabled
semantic command and a supervised visual route. Any visual route needs the
exact anchor and destination visible together across independent openings
and must stop when either is ambiguous. This run supports no automation
decision and leaves the empty-notebook prerequisite unmet.

Both temporary recorders stopped. Raw images were discarded after review
to avoid retaining unrelated study content. No creation command was
invoked and the existing Disposable test note was left untouched.

## Alternative creation routes and recommendation

The previous passes established trusted native AX access, non-activating
display capture, independent polling, and complete traversal of an
observed Selection popup. They did not pair the actual Bible Reference
popup with its notebook command. Successful input, an on-screen Bible
location, a retained Inspector label and zero AX events each proved less
than initially hoped. The relevant requirement is to bind a notebook and
Scripture Reference before creation. The Bible context menu is one way
to do that. The Notes Tool now provides a second candidate, so another
full-display Bible popup experiment would not resolve the highest-value
remaining question.

### Local evidence on Office Mac

On Logos 56.0.0.0242, a short-lived diagnostic enumerated seven windows
and opened the Notes Tool using the Notes Tool URI from Logos's public
help link. The app registered `logos4` locally. Navigating into the Notes
Tool and selecting Notebooks → Disposable used controls identified
inside that panel. The notebook and sidebar buttons had readable roles
and bounds, but no enumerated actions in this pass. A pointer hit inside
each uniquely identified control's current bounds achieved the view
navigation. The resulting Notes filter visually showed **Notebook:
Disposable (1 result)**, and AX reported a notebook label and a
`Disposable 1 note` button. The Documents outline also has a Disposable
label and is outside the proposed targeting scope.

- The main Notes toolbar `New note` was an `AXButton` whose action query
  succeeded with `AXPress`. Its identifier and enabled attribute were
  absent. This improves the earlier snapshot evidence. It does not prove
  invocation or the selected destination. A neighboring, unlabeled
  `AXButton` exposed `AXPress`. Its adjacent bounds and the visible
  chevron distinguished it from the creation button. Pressing only that
  chevron opened the options popup.
- At first the popup showed **Reference → New note on Romans 8:23**.
  The Bible location field was a settable `AXTextField` with
  `AXConfirm`. After non-writing navigation to Romans 8:28, the field
  and main button help text updated, while the already-open popup still
  exposed the old 8:23 row. After closing and reopening the options
  menu, the same cropped frame showed **Notebook: Disposable (1
  result)** and **Reference → New note on Romans 8:28**. This stale
  popup is a concrete wrong-verse hazard. Always reopen after navigation
  and check the fresh popup against the location and main control.
- The reopened popup's direct children were seven elements, all
  `AXStaticText` or `AXImage`. The labels included plain **New note**,
  **Reference**, **New note on Romans 8:28**, and **Highlight Romans
  8:28**. In the corresponding 492-node sample the traversal reported
  no pending children, depth omissions or child-read errors. The exact
  creation row had no identifier, exposed enabled state, or action. The
  **Reference** heading and target label can scope a read-only check.
  The main button's `AXHelp=New note on Romans 8:28` provides a separate
  semantic candidate whose actual effect remains untested. The visual
  frame proves the filter and action label are visible together, while
  destination inheritance for this anchored variant still needs
  readback after an approved creation.

No creation or editor action was invoked. The existing note was
preserved. The diagnostic processes exited and the screenshots were
discarded after extracting these observations.

### Route comparison

| Route | Destination and anchor | Targeting, cost and decision |
|---|---|---|
| Notes Tool, Reference option | The selected notebook and explicit Scripture Reference option are visible together. The documented selected-notebook default covers the Notes Tool's New note workflow. The Reference variant's destination is unverified in a live save. | Best supervised candidate. The popup row is readable but has no AX action. Human selection of the explicit row avoids guessing what the main button does. A future adapter can evaluate the scoped main-button action, or a fresh visual and AX match for the exact row if warranted. Local only, with no new infrastructure. |
| Notes Tool, plain New note followed by Add anchor → Reference | The selected notebook is verifiable before creation. The documented editor workflow can assign an explicit passage to a new note. A blank unanchored draft may exist and sync before the anchor is set. | Viable design fallback with an extra mutation and more interruption states. Independently validate the new editor and anchor dialog first. Reject Active Reference, extra anchors and any fallback that switches notebooks after creation. Standalone unanchored creation would require its own approved scope and acceptance plan. |
| Notes Tool selected text, Selection Menu, or keyboard `N` | Selected text can produce an edition-specific Selection. The shortcut takes no named notebook argument, and a preselected notebook was not shown to bind that entry point. | Focus-dependent and susceptible to repeated input or the wrong selection. No deterministic mapping from this route to both destination and Scripture Reference was established. |
| Bible Dynamic Toolbar Add note | Logos documents the action, and its Spanish guide distinguishes selected text from the current reference when no text is selected. No pre-creation notebook binding was established. | Possible anchor shortcut with a destination gap. The local main-window guide contained multiple unrelated Add note labels. Global label matching is unsafe. |
| Bible context menu, Reference → Add note → named notebook | The vendor documents named-notebook selection, and the owner previously saw the exact pairing. The live combined visual and AX capture never established the target command independently. | Reasonable manual fallback. Native navigation was not reproducible for the required context. Further popup instrumentation offers less value than qualifying the Notes Tool route. |
| Command Box, app links, AppleScript, COM, public API | The documented link and Command Box allow navigation. No public macOS create command accepting notebook, passage and body was found. The installed bundle had no AppleScript enablement marker or scripting dictionary in the inspected resource directory. Faithlife's Community notes are group-oriented. | Retain links for navigation. Windows COM is a different platform and the community documentation says third-party consumers are unsupported. No supported macOS write interface was identified. |
| Mobile, web, guided Workflows, or import | Mobile supports note creation and notebook selection, and Logos documents web availability. Guided Workflows can assign a workflow-generated notebook. The documented BibleWorks import targets imported notes. | These do not provide evidence of a stable single-note Mac command with the approved notebook and anchor. Import, generated notebooks and remote browser automation add inappropriate scope. |

Sources for the workflows and interfaces above are
[Logos Notes Tool](https://support.logos.com/hc/en-us/articles/360017978372-Record-Your-Insights-Using-Notes),
[Add and Manage Note Anchors](https://support.logos.com/hc/en-us/articles/360031314832-How-Do-I-Add-and-Manage-Note-Anchors),
[Organize Your Notes with Notebooks](https://support.logos.com/hc/en-us/articles/360018492791-Organize-Your-Notes-with-Notebooks),
[Keyboard Shortcuts](https://support.logos.com/hc/en-us/articles/360016370932-Keyboard-Shortcuts),
[Spanish Notes Tool guide](https://support.logos.com/hc/es/articles/360017978372-Herramienta-de-Notas),
[Bible navigation](https://support.logos.com/hc/en-us/articles/360036510891-2-Navigate-within-Your-Bible),
[Desktop Commands](https://community.logos.com/wiki/commands-and-reference/desktop-commands/),
[Logos COM API](https://community.logos.com/wiki/commands-and-reference/logos-4-com-api/),
[Faithlife Developer Center](https://developer.faithlife.com/),
[Guided study options](https://support.logos.com/hc/en-us/articles/360018035692-What-guided-study-options-does-Logos-offer),
and [Import BibleWorks Notes](https://support.logos.com/hc/en-us/articles/360016299072-Import-BibleWorks-Notes).

### Verification and decision boundary

For any route that produces the intended note, the current source for
`search_personal_studies` supports a notes-only unique-marker query
without a passage filter. The normalized item can independently
corroborate the short text, notebook title and resolved reference. The
reader strips rich text, can skip blank notes and bounds scans. The
normalized reference does not establish Reference versus Selection or
prove that a second blank draft does not exist. Use the Notes UI for
anchor kind, anchor count and baseline reconciliation. A live read of a
created note was outside this pass.

**Next owner approval** (superseded by the [independent
review](#gate-b-procedure-as-approved)). Have the owner identify an already-empty,
uniquely named disposable notebook. The current Disposable contains one
note and is ineligible. Present the exact account, empty notebook,
Romans 8:28, full proposed plain-text body and unique marker. Ask for
permission for **one owner-performed activation of the explicit
Reference → New note on Romans 8:28 row** in that notebook's Notes
Tool. Explain that a provisional note may appear or sync immediately.
Before activation, revalidate the empty filter and the fresh Reference
row in one frame. After activation, verify the distinct new editor,
actual notebook and one Reference anchor before entering the approved
body. Stop on any mismatch without editing, moving, deleting or
recreating a note. Verify persistence after reopen and follow Gate B's
readback and recovery checks. A successful one-note test does not
qualify the separate main-button AX invocation.

Vendor permission is distinct from technical feasibility. Logos's published
terms restrict automated access and a Logos employee publicly stated
that using unofficial MCPs violates those terms and risks suspension
(corrected 2026-12-26; this previously said "unsupported"). That is the
general position. The owner has since declared an individual exemption, so
see [authorization status](#authorization-status) for what applies here.
The existing reader describes a technical verification option. A manual UI-only trial can establish the Logos
workflow, but it does not meet the dual UI/MCP verification criterion
by itself. Keep Plus and Business read-only and preserve the local
approval and no-replay boundaries for any future implementation.
[Logos Terms of Service](https://www.logos.com/terms),
[Logos employee statement on MCP access](https://community.logos.com/ideas/english-suggestions/ai-workflows-r17599/).

## Independent review, 2026-12-26

A second agent reviewed the plan, the probe sources, the surviving logs,
the recorded raw probe output and captured frames, the reader source, and
the vendor pages. It first held back live checks because of the general
vendor statement. After the owner declared an exemption, it ran the
read-only live qualification below. No note or notebook was created, edited
or deleted, and no setting or database was changed.

### Authorization status

| Layer | Status |
|---|---|
| General Terms | The [Terms](https://www.logos.com/terms), last amended 1 May 2026, restrict automated access without prior permission (section 4), systematic automated tools (section 23) and AI-related use (section 24). |
| General MCP position | A [Logos employee reply](https://community.logos.com/ideas/english-suggestions/ai-workflows-r17599/) of 4 December 2026 says using unofficial MCPs violates the terms. It addresses users generally and does not decide an individually authorized case. |
| Individual exemption | **Declared by the account owner on 2026-12-26.** Section 4 itself contemplates prior permission. |
| Declared scope | Use of the MCP integration for reading and writing. |

The exemption is recorded on the owner's statement. This review has not seen
the underlying document, and it should not be added to this public
repository. On that basis, read-only qualification, MCP readback and the
existing connectors may continue. The connectors were not changed.

These points are not stated in the declaration. The owner should check them
against the exemption; none blocks the owner-performed Gate B:

- Does writing include operating the Logos interface by Accessibility
  automation? Confirm before any automated creation.
- Does it cover sending results to a cloud AI service, and every person who
  can use the Business profile?
- Does it have an expiry date, conditions, or a named account or device?

### Live read-only qualification

Run on 2026-12-26 against Logos 56.0.0.0242 with a purpose-built probe. It
could only press the unlabeled dropdown arrow, set the Bible location field
and close one extra panel. It had no code path to press New note.

| Check | Result |
|---|---|
| Session | One Logos account folder exists. The running app has that folder's notes database open, and it is the path the reader uses by default. |
| Three fresh openings | **3 of 3 passed.** Each followed a move to another verse and back. Reference preceded exactly one New note on Romans 8:28, and the button help matched. |
| Dropdown left open during navigation | Stale 3 of 3 times. It never refreshed by itself. |
| Main button help after navigation | Corrected itself after 0.34 to 0.47 seconds in six navigations. |
| Dropdown arrow | Toggles. One press reported success while the dropdown stayed closed. |
| Reference row | Text only, with no action, in every opening. |
| Notebook filter | **Not readable in this pass.** The existing Notes panel exposed its toolbar but not its web content, even with Logos in front. |
| Second Notes panel | Opening `logos4:NotesTool` added a panel, so two New note buttons existed and the probe stopped. The extra panel was closed and the layout restored. |
| Empty notebooks | **None.** Every active notebook holds at least one note. |
| Existing Disposable note | It has no anchor, so it is not evidence for the Reference route. How it got its notebook is unknown. |
| Side effects | The highest note ID and latest note modification time matched before and after. |

The Share button still said "Select a notebook" in the earlier recorded
sample where the Disposable filter was active. Filtering may therefore not be
the same as selecting a destination. This is a further reason to check the
notebook before typing.

### Notes Tool findings checked against raw evidence

| Claim | Verdict |
|---|---|
| Filter showed `Notebook: Disposable (1 result)` | Confirmed in the captured frame. |
| Dropdown showed Reference → New note on Romans 8:28 | Confirmed in the frame and the AX output. |
| That row is readable with no action | Confirmed: `AXStaticText`, action query succeeded, empty list, no identifier or enabled state. |
| Main New note button exposes `AXPress` and help naming Romans 8:28 | Confirmed. Enabled state and identifier are absent. |
| An open dropdown kept the old verse after navigation | Confirmed: row said 8:23 while the button help said 8:28. |
| Notebook assignment and save behavior unverified | Correct. |

The earlier record omitted or did not reconcile these points:

- **The main button's help also goes stale.** In the sample taken right after
  navigation returned success, it still said 8:23. It said 8:28 in the next
  sample about four seconds later. One read of the help text is not a
  freshness check.
- **The chevron is a toggle.** After navigation the first press closed the
  dropdown and the second opened it. Both returned success, so a success
  status does not show that the dropdown is open.
- **Only one dropdown opening showed 8:28**, the session's account was not
  checked, and empty notebooks were not surveyed. The live qualification
  above now covers all three.
- Path indices changed between samples and cannot be selectors.

### Main button versus the Reference row

They are separate controls, and equivalence is **unproven**. The help text
suggests the main button would create the Reference note. Against that, the
dropdown lists plain **New note** as its own command, the button carries that
same name, and the Logos guide says New note creates an unanchored note.
Read-only inspection cannot resolve this. Do not treat the button's `AXPress`
as the Reference action. The explicit row has no semantic action, so there is
currently no qualified semantic target for automated creation.

### Gate A status

| Requirement | Owner-performed creation | Automated creation |
|---|---|---|
| Vendor authorization | Exemption declared | Confirm that it covers interface automation |
| Account and session | Met; owner confirms the displayed account | Met for this session |
| Explicit Reference, Romans 8:28 | Met, 3 of 3 | Met, 3 of 3 |
| Fresh reference state | Met with the close, wait, reopen rule | Met with two matching reads |
| Destination notebook | Checked by eye, then before typing | **Not met.** Filter not dependably readable; destination unproven |
| Semantic creation action | Not needed | **Not met.** The row has no action; the button is unproven |
| Duplicate protection | Single click plus database counts | Design only |
| Empty, uniquely named notebook | **Owner must create it** | Same |

This table records the position before Gate B ran.

**Gate A was qualified for the supervised experiment once the notebook
existed. It was not qualified for automation.** Real creation was needed to learn
whether the Reference row files its note in the filtered notebook with
exactly one Reference anchor. Whether the main button behaves the same is a
second question needing its own approved creation.

### Gate B result

**PASS, 2026-12-26.** One creation was made and none was retried.

**Changes from the procedure.** The owner created the notebook, then told the
agent to do the remaining work. The computer-use permission request timed out
three times, so the owner approved a local script for the one click and the
typing. The creation was therefore agent-performed, not owner-performed. It
used a mouse click at the row's reported position, not an Accessibility
action, and did not go through the MCP. No screenshots were taken. Whether
the exemption covers interface automation is still for the owner to confirm.

| Check | Evidence | Result |
|---|---|---|
| Destination | The blank note was in the test notebook before typing | Pass |
| Anchor | One `reference` entry, `bible+nkjv.66.8.28`; no text ranges | Pass |
| Body | Exact match in the database, MCP and Logos UI | Pass |
| Count | One new ID, active notes up by one, notebook holds one | Pass |
| Marker | One match | Pass |
| Blank or misplaced notes | Blank count returned to baseline | Pass |
| Existing notes | All 5,161 record fingerprints unchanged | Pass |
| Notebooks | Only the test notebook's own record changed | Pass |
| MCP readback | One match, status complete, no warnings | Pass |
| After restart | Same note ID, external ID, timestamps and content | Pass |
| Other devices | Upload queue emptied; not checked on another device | Not tested |

What it established:

- The Reference row files its note in the notebook selected in the Notes Tool.
- Clicking the row **immediately saves a blank note** with its notebook and
  anchor, before any typing. An interruption here leaves a blank note that
  the MCP reader cannot see.
- That blank record allows destination and anchor to be verified before any
  text is entered.
- The new editor takes keyboard focus, and the body is saved automatically.
- A Notes panel opened with `logos4:NotesTool` exposed its filter and sidebar.
  Panels already open often did not.
- Selected Bible text changes the button to "New note on selected text".
  Opening `logosref:Bible.Ro8.28` restored the reference.
- The Accessibility hit test sees through the dropdown to the panel behind
  it. The window server's window order is the reliable check.
- After the restart Logos opened without the previous panel layout.

### B2 result

**PASS, 2026-12-26.** Approved by the owner, performed by the agent with the
local script. One press was sent and none was retried.

| Check | Evidence | Result |
|---|---|---|
| Action | `AXPress` returned success; no pointer or dropdown used | Pass |
| Destination and anchor, before typing | Blank note in the test notebook with one `reference` entry, `bible+nkjv.66.8.28` | Pass, same as the Reference row |
| Body | Exact match in the database, MCP and Logos UI | Pass |
| Count | One new ID; notebook went from one note to two | Pass |
| Marker | One match | Pass |
| Other records | All 5,162 earlier fingerprints unchanged, including the Gate B note | Pass |
| Blank notes | Returned to baseline | Pass |
| After restart | Database, MCP and Logos UI unchanged | Pass |

This settles the earlier question for one state: **when the button's help
reads New note on Romans 8:28, the button creates the Reference note.** The
guide's description of an unanchored note did not apply in that state. The
button follows its help text, so other states remain unsafe. With text
selected it reads New note on selected text, and with no Bible open it had
no help. Neither state was tested.

Upload of the new note took longer than 20 seconds. Do not treat a local save
as proof of sync.

### Design and build

The [local create-only tool design](design/2026-12-26-create-only-note-tool-design.md)
has passed phase 1 (built and tested offline) and phase 2 (live rehearsal with
no press). **Phase 3 (repeated creation) failed at note 02 of 10**, leaving one
partial note. After fixes and a review, two single notes passed. A final
500-character test **failed safely**: Logos changed a quotation mark, so the tool
now refuses straight quotes. A second review found four problems, all fixed. The
owner then accepted it and turned it on for supervised local use. See
[Qualification and readiness](design/2026-12-26-create-only-note-tool-design.md#qualification-and-readiness). It follows the constraints under [Direction if Gate B
succeeds](#direction-if-gate-b-succeeds), using the main button's `AXPress`:

1. Take the lock, record intent and fingerprint the notes database.
2. Open the verse and one fresh Notes panel, then select the notebook.
3. Require two matching reads of notebook and verse, then press once.
4. Read the blank note back. Type only if its notebook, anchor and empty
   editor are confirmed.
5. Verify the saved body and every earlier fingerprint, then close the record.

Open items for the design: selecting the notebook still needs a pointer click,
typing needs Logos in front, an interruption leaves a blank note for a person
to reconcile, and a Logos update could change any of this. Repeatability needs
an approved set of further test creations. The owner should also confirm that
the exemption covers interface automation before regular use.

### B2 procedure as approved

**Question.** Does `AXPress` on the main New note button create the same
anchored note as the Reference row? If so, a creation would need no mouse
position and no dropdown.

| Item | Value |
|---|---|
| Notebook | `MCP Gate B 2026-12-26`, baseline exactly one note |
| Expected anchor | Reference, Romans 8:28, exactly one |
| Marker | `LMCP-GB2-20261226-R828-9M2X` |
| Body | `LMCP-GB2-20261226-R828-9M2X Controlled main-button test. Safe to delete.` |

1. Take a new baseline and confirm that the marker is absent.
2. Require one freshly opened Notes panel filtered to the notebook, no
   selected text, a closed dropdown, and two matching reads of the button help
   naming Romans 8:28.
3. Write a one-time lock, then send `AXPress` to the button once.
4. Before typing, read the blank note from the database. Continue only if its
   notebook and single Reference anchor are correct.
5. Type the body once, then repeat every Gate B check, including the restart.

**Decision.** Equivalent: the button becomes the candidate action for a
bounded adapter. Unanchored, misplaced or different: stop without typing,
leave the blank note, reject the button, and keep the Reference row. Nothing
is retried, corrected or deleted automatically.

### Gate B procedure as approved

The owner creates the note by hand in the normal Logos interface. This is not
an MCP write and does not test one. The agent only takes read-only
measurements before and after, through the MCP reader and read-only database
queries, and never sends input to Logos during the experiment.

| Item | Value |
|---|---|
| Notebook | `MCP Gate B 2026-12-26`, created by the owner. Leave Disposable alone. |
| Anchor | Reference, Romans 8:28, exactly one |
| Marker | `LMCP-GB-20261226-R828-7K4Q` |
| Body | `LMCP-GB-20261226-R828-7K4Q Controlled create-only test. Safe to delete.` |

**Preparation, needs approval.** The owner opens the Notebooks tab in the
Notes sidebar, clicks the plus icon, enters the exact name and presses Enter.

**Baseline.**

1. The owner confirms the account shown in Logos, closes Logos on other
   devices, and keeps exactly one Notes panel open.
2. The agent records the highest note ID, active note count, blank-note
   count and pending sync count. It confirms that exactly one active notebook
   has the name, that it holds zero notes, and that the marker is absent.

**Creation.**

3. The owner selects only the test notebook, sets the Bible to Romans 8:28,
   closes any open dropdown, waits two seconds and opens it again.
4. Continue only if the filter names the test notebook with zero results and
   the row under **Reference** reads New note on Romans 8:28.
5. The owner clicks that row **once**. Do not use the main button, the `N`
   shortcut or a double click. A blank note may exist, and sync, from here.
6. Before typing, the owner checks that the editor shows the test notebook
   and one Romans 8:28 anchor. The agent polls the database for up to 60
   seconds for one new note. If the editor is wrong, or a new row shows the
   wrong notebook or anchor, stop and type nothing. If no row appears yet but
   the editor is right, continue and record that saving was delayed.
7. The owner enters the body once and waits 30 seconds. The guide does not
   document desktop autosave timing, so record what happens.

**Verification.** All must hold:

- Exactly one note ID above the baseline, and active notes up by exactly one.
- The blank-note count is back at its baseline.
- The new note is in the test notebook and its body matches exactly.
- Its anchor data has one `reference` entry for Romans 8:28 and no
  `textRange` entry. This separates Reference from Selection, which the
  normalized MCP result does not.
- An MCP marker search returns one matching note with that notebook and verse.
- The Logos UI agrees.

**Reopen.** The owner quits Logos normally and reopens it. Repeat the
verification and record whether the note ID and external ID are unchanged.

**Reconciliation.** Never click again after a possible creation, even if
nothing appears. Poll read-only for two minutes, then compare against the
baseline, including blank, misplaced and trashed notes. The MCP reader omits
notes with null content, so its silence proves nothing. Record the result as
created, partial, misplaced, duplicate or unresolved. Do not edit, move or
delete anything; cleanup is a separate owner decision.

**What a pass proves.** The manual Reference route works once, in the right
notebook, and can be verified independently. It does not prove the main
button, repeatability or any automated write.

### Direction if Gate B succeeds

- One separate, local stdio-only command with one create operation. Do not
  register it in the remote profile or the existing server.
- Approval at the Mac, bound to a hash of account, notebook, verse and body.
- A cross-process lock. The current `withUiLock` is an in-memory queue, so it
  does not serialize the stdio and HTTP server processes against each other.
- An append-only journal that records intent before submission. Any entry
  without a confirmed result blocks new creates until a person reconciles it.
- Refuse to run unless exactly one Notes panel exists. Require a freshly
  opened dropdown and two matching reads of verse and notebook. Verify the
  dropdown's contents, never the press status. No automatic retry.
- Independent readback, including the blank-note check.
- Creation action: the main button's `AXPress`, proven once in
  [B2](#b2-result).

## Gate A: qualify the route

For the supervised Notes Tool route, apply the approval and pre-activation
checks above. The semantic action requirement below applies to autonomous
invocation. The owner-operated route still requires exact target evidence.

- Verify the live Logos account, application version, interactive session,
  execution process and its existing permissions. Confirm fresh read-only
  access to the intended account. A source checkout does not attest to the
  running build.
- Require an existing empty disposable notebook with a unique, confirmed
  name and no other user or device editing it during the experiment. If
  none exists, stop and request a separate user preparation step.
- Establish how the selected Notes context determines the destination
  before invoking any potentially mutating control. A Documents row and a
  label are insufficient. If the current inspection tool cannot establish
  the action, target or focus semantically, record the missing evidence
  and stop. A human-assisted experiment and a proven automation path are
  different outcomes.
- Identify the intended Scripture Reference route as far as the existing
  UI permits. Controls visible only after creation are experiment
  observations, not qualified prerequisites. Exact anchor kind and verse
  must be verified before body entry. If the only candidate route first
  creates a provisional note, disclose that in the proposal. If it cannot
  establish a valid destination before creation, stop.

## Gate B: one separately approved experiment

Present the account, notebook, exactly one Reference anchor (Romans 8:28),
full short plain-text body and unique marker, and the proposed verification
and reopen steps. Explain that invoking New note may immediately create a
blank draft and that Logos may sync it. Approval must precede that invocation.
Permission to run an experiment is separate from permission to implement.

Record the notebook's visible baseline and the marker in a local experiment
record before any input. Revalidate the destination immediately before
invocation. Invoke creation once. Verify a distinct new-note context, the
resolved Reference anchor and that the empty, focused editor belongs to that
note before entering text. Stop on any unexpected focus, modal, destination,
anchor or editor state. Match the entire body and observe save behavior.

Verify with both Logos UI and fresh notes-only MCP retrieval. Search for the
marker without a notebook or passage filter first, then compare the actual
body, notebook and resolved verse. The UI must establish Reference versus
Selection. The reader can flatten content, skip blank notes and bound
results. A complete marker search establishes one matching readable body
within its scope; it cannot establish that no blank or misplaced draft
exists. Compare the notebook baseline and inspect recent Notes UI where
possible. Report uniqueness as unresolved if relevant UI state cannot be
accounted for. After confirmed save, reopen Logos normally when safe,
rediscover the note independently and repeat the checks. Record candidate
IDs as evidence, not proof of durable identity across sync. Cross-device
sync is a separate observation.

## Recovery

Before a potentially mutating action, a demonstrably blocked attempt can be
requalified. Once creation may have happened, preserve the original marker,
last known state and evidence. Use bounded read-only polling, inspect recent
Notes for blank or partial drafts, and reconcile against the baseline. A
timeout or missing marker is never evidence of non-creation. Do not retry
any potentially submitted attempt in this experiment, even if subsequent
checks suggest no note was created. Do not edit, delete or clean up
automatically. Report unresolved or incorrect results for human review.

## Gate C: future design and review

One verified creation establishes feasibility on that setup. It supports
designing a bounded local adapter for separate approval. It does not
establish repeatability, a production-ready control surface or permission
to implement. Start with one local create operation and a local approval
bound to the exact proposal. An internal request journal, single-writer
lock and read-only reconciliation should prevent automatic replay after a
crash. Model process termination at the submission boundary and ambiguous
responses before further live trials.

Keep Plus and Business read-only. Exclude notebook creation, append, update,
deletion, bulk operations, remote write exposure, direct SQLite writes,
undocumented APIs and generic scripting.

An independent high-reasoning review is most useful after Gate A supplies
the actual semantic actions and target evidence, and before the first
approved mutation if uncertainties remain. Give the reviewer just this
plan, the preflight and new evidence. Ask them to challenge wrong-target
and autosave risks, verification blind spots and crash/replay handling.
