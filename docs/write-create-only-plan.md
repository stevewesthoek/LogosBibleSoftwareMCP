# Logos MCP create-only upgrade plan

## Decision

Continue only with read-only qualification. Astra's review and the
[Mac preflight](write-feasibility-preflight.md) justify investigating one
supervised creation. They do not establish that the current tooling can
deterministically target the notebook, invoke creation, or verify a save.
This plan grants no execution or implementation authority.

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

## Gate A: qualify the route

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
