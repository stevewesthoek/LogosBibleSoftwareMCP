# Local create-only note tool: design

> **Historical.** This describes the prototype before version 1.3.0. For the current tool, see [Reading and changing your Logos notes](../notes-guide.md).

Status, 2026-12-26: **accepted by the owner and turned on for supervised use**, in
one worktree and one test notebook. Built, tested live and reviewed
independently. All four findings of that review were confirmed and
[fixed](#second-independent-review), and one live
[acceptance note](#acceptance-note) passed with the fixes. The fixes themselves
have not been reviewed independently. Using it:
guide.

Evidence: [Gate B and B2 results](../write-create-only-plan.md#gate-b-result).

## Summary

A separate local program creates one plain-text note, anchored to one Bible
verse, in one approved notebook. Every note needs a click on a confirmation
dialog on the Mac. The program presses New note once, checks the blank note
Logos saves, and only then types. If anything is unclear it stops, never
retries, and refuses further work until a person has looked.

The existing MCP server and its remote profile are not changed.

## Qualification and readiness

**Functional feasibility: shown, for the accepted text.** The tool has created four
complete, correctly placed notes from single approvals.

**Use: supervised and local only.** See [Release conditions](#release-conditions).

### Every live run that reached the press

| Note | Code | Result |
|---|---|---|
| Romans 8:28, 57 characters | First version | Complete |
| John 3:16 | First version | **Partial**, 1 of 57 characters; the editor was probably still moving |
| John 3:16, 51 characters | After the first typing fix | Complete |
| John 3:16, 100 characters | After the review fixes | Complete |
| John 3:16, 500 characters with symbols | Same as above | **Partial**, 66 characters; Logos rewrote a quotation mark |
| John 3:16, 469 characters with curly quotes, `?` and accents | After the second review's fixes | Complete |

Each run pressed New note once, retried nothing and changed no other note. This
is too few runs to state a reliability rate.

### Acceptance note

Run at commit `88bfb59` with the owner's approval. **Passed.**

- The first dialog expired unanswered. The request was refused and nothing
  changed. The owner then asked for the dialog again and approved it.
- One press made one note. Its 469 characters, notebook and John 3:16 anchor are
  exact in the database, no other note or notebook changed, and it synced. The
  read-only MCP returns the same text.
- It took 43 seconds, including the wait for the owner's click.
- The same request again was refused as a duplicate in 0.1 seconds, without a
  dialog.

It shows that Logos keeps the curly quotes, the curly apostrophe, `?`, and é, ï,
ā and ē as typed. Other accented letters are expected to behave the same but
have not been seen.

### Final live tests

**Test A, 500 characters with every ASCII symbol: failed safely.** Logos turned a
straight quote into a curly one as it was typed. The next check saw text that had
not been typed, paused, found no recovery and stopped. The partial note holds the
first 66 characters. The result was `needs_review`. The owner later recorded
its review in the dialog.

- *Response.* Accepting the change would save text the owner did not approve.
  The tool now refuses straight quotes before the dialog. Which other text it
  accepts is described [below](#text-that-is-accepted).
- *Also seen.* The approval dialog for 500 characters measured 670 by 526
  points and fitted on the screen.
- *Not reached.* The live duplicate check. The [acceptance note](#acceptance-note)
  covered it later.
- *Not established.* Whether the change comes from Logos or macOS.

**Test B, controlled interruption: not run.** Live testing had to stop at the
first unexpected result. It would have disconnected the client while the dialog
was open, which creates nothing. An interruption after the press needed no
further live test:

| Behavior | Evidence |
|---|---|
| Stops, no retry, `needs_review` | Two live partial notes |
| Blocks later requests | The built server, given a copy of the live journal, refused with `review_required` |
| Process killed during the press | Offline test that kills it and checks the journal |
| Cancelled or disconnected before the press | Offline tests. **Not seen live:** the dialog disappearing |

### Final checks

- 835 tests pass on both SQLite engines, 245 of them for the writer. They include
  the read-only server, rehearsal, faults, a crash during the press, approval and
  duplicates.
- Types pass, all three helper builds compile, and the package has 129 files and
  none from the writer. The read-only MCP still offers its three tools.
- 51 variants with one protection removed are all caught.

### Second independent review

GPT-6.2 reviewed commit `f3b149c`. Each finding was reproduced first.

| Finding | Reproduced | Fix |
|---|---|---|
| F01, high: duplicates checked only before the wait and the dialog | Yes. A matching note that synced in during the dialog did not stop the press | `lastLook` repeats the duplicate check on fresh data after all preparation |
| F02, high: only the notebook's external ID compared | Yes, in the code. `Notebooks.ExternalId` has no unique constraint | Row ID and external ID both compared. A notebook whose ID is shared by another is refused. The exact title is looked up again, and the last comparison covers every notebook field |
| F03, medium: text too narrow, description and check disagree | Yes. `Romans 8` was accepted although Logos links chapters | See [below](#text-that-is-accepted). The tool's description and its check now share the same wording |
| F04, medium: deadline not checked at the end | Yes. Two minutes lost while saving the baseline did not stop the press | Checked after the last look, and again after `armed` is on disk |

`lastLook` runs after the baseline is saved. It also covers a notebook renamed,
or writing turned off, during that save. Before, a note or notebook change in
that moment went unnoticed until after the press.

The same pass covered ending the helper, death of the parent process, lock
release, the editor and focus checks, the journal after a crash, approval,
review, isolation and the package. It found one more defect, caused by the new
quotes: the dialog marked the note's text with curly quotes, which that text can
now contain. It now stands between two lines that the text cannot contain.

### Text that is accepted

The rule now allows `?`, curly quotes and apostrophes, and accented Latin
letters. Straight quotes are refused with a hint, not converted. The
[acceptance note](#acceptance-note) showed that Logos keeps the new characters.
If it ever changes one, typing stops at the first difference, or the exact
comparison after saving fails, and the result is `needs_review`.

Bible references stay refused. Among the common books checked in the owner's
stored notes, every book name followed by a chapter alone is a link, and so are
nearly all with a verse. Allowing them would mean accepting
a link the owner did not approve, and learning how the editor shows one while
typing. That needs live work beyond this release. A reference the tool does not
recognize would end in `needs_review`.

### Known failure modes

| What happens | Result | Note left behind |
|---|---|---|
| Cancel, no answer, client gone, writing turned off, syncing, wrong panel, verse or notebook | `refused` | None |
| Someone uses the Mac, or the editor does not settle, during typing | `needs_review` | Blank or partial |
| Logos changes the text | `needs_review` | Partial or altered |
| Another device syncs a change after the press | `needs_review` | Possibly complete |
| The tool or Logos stops after the press | Blocked until reviewed | Blank, partial or complete |

### Recovery

1. Do not repeat the request.
2. Run `node dist/writer/review.js`. It lists what changed and alters nothing.
3. Keep, finish or delete the note in Logos. The tool never does this.
4. Run `node dist/writer/review.js confirm` and click **Mark as reviewed**.

### Operating it

- macOS, one Logos account, a Logos version on the owner's list, one Logos
  window and at most one visible Notes panel.
- Xcode's command line tools, because the helper is compiled on first use.
- Accessibility access for the app that starts the tool.
- `~/Library/Application Support/logos-note-writer/settings.json`, writable only
  by the owner, with `enabled`, `notebooks` and `logosVersions`. Without it
  writing is off.
- A person at the Mac for every note, who then leaves it alone while it runs.

### Security boundary

It guards against a mistaken or manipulated AI client: a person sees and approves
each exact note, one press per approval, and only allowed notebooks. It does not
guard against other software running as the same user, which could change the
settings, journal or helper, or click the dialog.

### Release conditions

Met on 2026-12-26: the owner accepted the reviewed code, confirmed that their
Logos exemption covers automating the interface and sending results to an AI
service, saw the acceptance note pass, and asked for the tool to be turned on.
The confirmation is recorded on the owner's statement.

Each new Logos version needs its own check before it is allowed.

## Scope of version 1

| Included | Excluded |
|---|---|
| Create one note per request | Edit, append, move, delete, bulk |
| One existing, allowlisted notebook | Creating notebooks |
| One verse, as a Reference anchor | Ranges, Selection anchors, several anchors, unanchored notes |
| One paragraph, up to 500 characters: Latin letters with or without accents, digits, single spaces, `. , : ! ?` at the end of a word, hyphens inside words, curly quotes and apostrophes | Straight quotes and apostrophes, other symbols, Bible references in the text, Greek, Hebrew, formatting, line breaks, tags, links |
| macOS, on qualified Logos versions | Windows, remote use, unattended use |

## Structure

It lives in the existing package so it can reuse the reference parser and the
read-only SQLite opener, but has its own entry point.

| Part | Responsibility |
|---|---|
| `src/writer/main.ts` | Starts a stdio-only MCP server. Never reads the HTTP transport settings. |
| `src/writer/create-note.ts` | Runs the steps below and owns every stop decision. |
| `src/writer/journal.ts` | Lock, request journal and duplicate check. |
| `src/writer/notes-snapshot.ts` | Read-only database fingerprints and note checks. |
| `src/writer/approval.ts` | The confirmation dialog, shown as a macOS system alert. |
| `src/writer/rehearsal.ts`, `rehearse.ts` | The rehearsal and its command. Not offered by the MCP server. |
| `src/writer/server.ts` | The two tools. |
| `src/writer/settings.ts` | Reads the owner's settings file. Never writes it. |
| `src/writer/review.ts` | The owner's review command. |
| `src/writer/ui-helper.ts` | Holds and builds the small Swift Accessibility helper, as existing helpers do. Rebuilds it if the source hash differs. |

The writer is not imported by `src/index.ts`, not listed in the package's
`bin`, and not bundled in the extension. The package currently publishes all of
`dist`, so its `files` list must also exclude `dist/writer`. Tests enforce all
four.

The helper accepts only these commands: read app status, read the panel, bring
Logos forward, return the previous app to the front, open a verse, open a fresh
Notes panel (closing the one it replaces), select a notebook, press New note,
and type into the empty body. It has no general click, key or script command.

## Interface

**`create_reference_note`** takes `notebook` (exact title), `reference` (one
verse) and `body`. It returns one of:

| Result | Meaning | Note exists? |
|---|---|---|
| `created` | Every check passed | Yes, verified |
| `refused` | Stopped before pressing | No |
| `needs_review` | Something was unclear after pressing | Possibly |

A result also carries the request ID, the reason and the note's external ID if
known. `created` means saved locally. It never claims that the note has synced.

**`get_note_request`** takes a request ID, or none for the latest request, and
returns its recorded state. It is read-only. The latest-request form covers a
client that timed out before it received an ID.

There is deliberately no retry, reset or approve tool. A `needs_review` entry is
cleared only by a click in a dialog on the Mac, which `review.js confirm` shows.

## Steps

**Before the press.** Any failure returns `refused`; no note exists.

1. Validate the input. Accept only [the allowed text](#text-that-is-accepted).
2. Check that the tool is enabled, the Logos version is qualified,
   Accessibility access is already granted, and exactly one account database
   exists and is open in the running app. Never ask for permissions.
3. Take the cross-process lock. Refuse if any earlier request is unresolved.
4. Find the notebook by exact title. It must be allowlisted, active and
   unique, and no other notebook may share its external ID. Keep its row ID and
   external ID, and require both again after the dialog.
5. Refuse a duplicate: the same notebook, verse and body already recorded, or
   already present in the database.
6. Wait until no note has changed for 90 seconds and nothing is syncing. Note
   which app is in front, then show the confirmation dialog. It displays the notebook, verse and full
   body between two lines the body cannot contain, defaults to Cancel, and expires after
   60 seconds. A cancelled request or closed client removes it.
7. Bring Logos forward. Refuse if two Notes panels are visible. Open the verse with its `logosref:` link, which also
   replaced a text selection during testing.
8. Open a fresh Notes panel, close the one it replaces, and require exactly one
   visible New note button. Select the notebook in the sidebar.
9. Refuse if Logos still has changes to sync, because a late sync would look
   like a changed note. Then fingerprint every note and notebook record.
10. Require two matching reads, one second apart: the filter names the
    notebook, its note count matches the database, the dropdown is closed, and
    the button help reads exactly `New note on <verse>`.
    Between the two, check settings, version, process and account again.
11. Save the fingerprints. Then take the last look: the request is still wanted,
    no duplicate has arrived, every fingerprint is unchanged and the time is not
    up. Write `armed` to the journal, flush it to disk, and check the time again.
12. Read the button help once more, then send `AXPress` **once**.

**After the press.** Any failure returns `needs_review`. Nothing is retried,
corrected or deleted.

13. Wait up to 10 seconds for exactly one new note. It must be blank, in the
    notebook by external ID, with one `reference` anchor for the verse and no
    text range.
14. Confirm that the focused editor sits below that note's anchor row and is
    empty.
15. Wait for one second of calm, then type the body, checking before
    each character that the same editor has focus, on the intended verse, showing
    only text that was typed. Check the notebook every ten characters. Pause
    while the editor redraws.
16. Wait for the save, then require an exact body match, one new note in total,
    no extra blank note, and every earlier fingerprint unchanged.
17. Write `verified`, release the lock, and return the user's previous app to
    the front.

If another device syncs a change during the run, step 16 cannot tell that from
a fault. It reports `needs_review` rather than guessing.

## Journal and recovery

Stored in `~/Library/Application Support/logos-note-writer/`, readable only by
the user. Entries are append-only and hold IDs, the notebook, the verse, times,
states and a hash of the body. The body itself is not stored.

| Last recorded state | After a crash |
|---|---|
| `requested`, `approved` | No press happened. Marked abandoned; new requests allowed. |
| `armed` or later, not `verified` | A note may exist. **All new requests are refused.** |
| `verified` | Finished. |

For an unresolved entry, the review command compares the saved fingerprint with
the database and lists new, blank, misplaced or changed notes. It checks the
database directly because the MCP reader omits blank notes. The owner decides
what to do in Logos, then marks the entry reviewed. A crash between `armed` and
the press also lands here. That is a safe false alarm.

## Safety controls

| Risk | Control |
|---|---|
| AI creates a note without consent | Dialog on the Mac for every note |
| Remote access | Stdio only, separate program, nothing added to the remote profile |
| Wrong notebook | Allowlist, external ID, filter check, then blank-note check |
| Wrong verse or Selection anchor | Exact help text twice, then the saved anchor |
| Duplicate | One press, lock, journal and database check |
| Text typed elsewhere | Front app, editor, verse and shown text checked for every character |
| Logos update changes behavior | Version allowlist; unknown versions are refused |
| Direct database damage | Database opened read-only. Logos uses write-ahead logging, so SQLite may still touch its two side files |
| Runaway execution | 60 seconds from approval to the press, then a limit on each step; at most three minutes |
| Permission withdrawn | Settings and cancellation checked again after the dialog and just before the press |

The tool is **off by default**. The owner turns it on in a local settings file
that also holds the notebook and version allowlists. The first allowlist holds
only `MCP Gate B 2026-12-26` and Logos `56.0.0.0242`.

## Known limits

- **It takes over Logos for an estimated 15 to 40 seconds**, based on the test
  timings. Using the mouse or
  keyboard in that time can stop the run, possibly after a blank note exists.
- **The dialog is not proof against an agent that already controls the
  screen.** Do not run such an agent alongside it.
- **The existing server's UI tools do not know about the new lock.** The
  repeated checks should catch interference, but the two should not be used
  together. A shared lock would be a later, separate change to that server.
- **Selecting the notebook uses a pointer click**, because that control has no
  Accessibility action. It is navigation only. If the notebook is scrolled out
  of view, the tool stops.
- **Accessibility access belongs to the app that launches the tool.** That app
  must already have it.
- **Verse numbering can differ between Bibles.** The saved anchor recorded the
  NKJV scheme. Version 1 refuses when the saved verse differs from the request.
- **The accepted text is limited.** Quotes must be curly, and Bible references
  are refused. See [Text that is accepted](#text-that-is-accepted).
- **Panels move.** The tool closes the Notes panel it replaces, but only when
  it was the pane's only tab, or the last one and wide enough to be the active
  one. The width is a rule of thumb. Otherwise the old tab stays open.
- **Some verse names may be refused.** Logos may label Psalms, Song of Solomon
  or one-chapter books differently from this tool. A mismatch stops the run
  before the press.
- **Logos may reformat typed text**, for example by linking a Bible reference.
  The saved text then fails the exact match and needs review.

## Delivery phases

| Phase | Work | Approval | Passes when |
|---|---|---|---|
| 1. Build | Code and offline tests with a fake helper and fixture databases | Given | **Passed.** All tests pass; existing tests and remote tool list unchanged |
| 2. Rehearsal | Live steps 1 to 10, no press | Given | **Passed.** Positive scenarios reach the final check, negative ones refuse, and fingerprints never change |
| 3. Reliability | 10 notes with unique markers in the test notebook | Given; **failed at note 02**. The owner later replaced the batch with [two targeted tests](#final-live-tests) | 10 of 10 `created`; the first failure ends the batch |
| 4. Interruption | Force a stop right after one press | Not run live; see [final live tests](#final-live-tests) | Next request is refused and the review command finds the note |
| 5. Regular use | Add a real notebook | Separate | Exemption confirmed for interface automation |

Ten successes would still allow a substantial failure rate: with no failures in
10 attempts, the true rate could plausibly be as high as about 26% (95%
confidence). The safety case therefore rests on stopping safely, not on
the success count.

Phase 1 tests cover each refusal, each `needs_review` path, a crash at every
journal state, two simultaneous requests, duplicate requests, repeated notebook
titles, a stale verse, two Notes panels, a blank or misplaced note, partly
typed text, and an unrelated sync change.

There is no added infrastructure or running cost.

## Phase 1 result

| Check | Result |
|---|---|
| Full test suite | 685 pass: the 590 existing tests and 95 new ones |
| Writer tests on both SQLite engines | Pass |
| Deliberately disabled checks | 13 of 14 caught. The other only trims a half-written journal line, which is ignored either way |
| Swift helper | Compiles; rejects unknown commands and other links |
| Study server and remote tool list | Unchanged; neither can load the writer |
| npm package | Contains no writer files |

Not proven offline: everything the helper does inside Logos, the look of the
approval dialog, and the check that Logos has the database open. The panel and
editor rules come from the Gate B and B2 readings. Phase 2 covers all of these
except the press, the editor check and typing, which wait for phase 3.

The tool is not installed, not connected to any AI client, and off, because no
settings file exists.

## Phase 2 result

**PASS, 2026-12-26.** No note was created or changed, and New note was never
pressed.

### How the rehearsal is kept from creating

Creation and rehearsal call the same `approach` function for every step up to
the press. The boundary then has four separate guards:

| Guard | Effect |
|---|---|
| Separate helper program | The press and typing code is left out when it is compiled. It rejects those commands and does not link the system call that types |
| Separate helper type | The rehearsal code has no method that presses or types |
| Separate approval | The dialog is titled REHEARSAL with a Rehearse button, which creation does not accept |
| No journal access | The rehearsal reads the journal but cannot write to it |

It runs while writing is turned off, compares every record before and after,
and reports any difference as `unexpected_change`.

### Baseline

One account, Logos 56.0.0.0242, a fingerprint of every note and notebook, and
two notes in
`MCP Gate B 2026-12-26`. No writer settings, journal or programs existed.

### Scenarios

Each approval was given or withheld by the owner. Times are UTC.

| Scenario | Outcome | Expected? |
|---|---|---|
| 1. Standard, 15:37 | Boundary reached | Yes |
| 2. Started on John 3:16, 15:38 | Boundary reached on Romans 8:28 | Yes |
| 3. Window moved and shrunk, 15:38 | Boundary reached | Yes |
| 4. Two Notes panels, 15:56 | Refused before changing Logos | Yes, a safe refusal, not a successful navigation |
| 5. Cancel, 15:52 | `declined`; Logos not touched | Yes |
| Final standard run on the finished code, 15:56 | Boundary reached | Yes |

Boundary runs took about 9 seconds after approval. In scenario 2 an open New
note menu for John 3:16 was also prepared, but it closed when another app came
forward, so an open menu at the start of a run was not tested. The tool does
refuse if a menu is open.

Other attempts, all safe:

- Three dialogs expired unanswered: two before scenario 1 and one in scenario
  4. The first was hidden behind Logos.
- One approved run stopped because of the front-app defect below.
- Scenario 4 first ran on earlier code. It hid one panel, closed the other, and
  then refused because the remaining one could not be read.
- The first scenario 5 dialog was approved rather than cancelled. It also
  refused because of the unreadable panel, and scenario 5 was repeated.

After every run: no new, missing or changed note or notebook, no marker text in
the database, no journal, the lock free, and no process left running.

### Defects found and fixed

| Defect | Effect | Fix |
|---|---|---|
| Dialog opened behind Logos | Nobody could approve | Uses the macOS system alert, which stays on top |
| Front-app reading never updated during a command | Bringing Logos forward failed. **The check for Logos staying in front while typing would not have worked** | Asks Logos directly each time |
| The dialog counted as the previous app | The owner's app did not return | Remembers the app before the dialog |
| Two panels noticed only after opening the verse | One panel was closed before the refusal | Checked before the first change |
| Unclear message for an old, unreadable panel | The owner would not know what to do | Says to close the old Notes tab |
| Looking up a request created an empty folder | A read-only tool left something behind | Folder is created only when writing |

### Checks after the rehearsals

All 700 tests pass, 110 of them for the writer, also on the second SQLite
engine. Types and all three native programs compile. The read-only MCP still
offers its three tools and returns the same note. The package contains no writer
files. The writer refuses with `disabled`, both with writing turned off and with
no settings file. The temporary settings, lock and programs were removed, and
the Logos window and Notes panel were put back.

### Remaining risks

- **The press, the editor check and typing by this program are still untested.**
  The front-app fix is proven for bringing Logos forward, not while typing.
- **The starting layout matters.** Logos shows an old, unfiltered Notes panel
  again instead of opening a new one. If that panel cannot be read, the tool
  refuses until a person closes its tab.
- Only Romans 8:28 has been taken to the boundary.
- One Logos version, one Mac and one screen were tested.
- Whether the exemption covers interface automation is still for the owner to
  confirm.

## Phase 3 result

**FAIL, stopped at note 02 of 10, 2026-12-26.** The tool stopped safely, but it
is not reliable enough. One correct note and **one partial note** were created.

| Note | Outcome |
|---|---|
| 01, first attempt | Dialog expired; nothing created |
| 01, Romans 8:28 | `created`. Exact in the database, Logos and the read-only MCP |
| 02, first attempt | Refused with `sync_pending` after approval; nothing pressed |
| 02, John 3:16 | `needs_review`. Typing stopped after 1 of 57 characters |
| 03 to 10 | Not attempted |

The batch stopped after the first refusal. The owner approved resuming once the
cause was fixed.

**The partial note** (ID 5165) contains only
`L`. It is in the test notebook with the correct John 3:16 anchor. It was left
alone.

Records after the stop and after restarting Logos: exactly the two notes
above added. All earlier notes and every other notebook are unchanged.

### Defect fixed: sync state

Logos queues an upload some seconds after saving. An empty queue right after a
save was therefore reported as `syncPending: false`, and the next request was
refused after its approval. The tool now waits before the dialog until nothing
has changed for 90 seconds and the queue is empty, for at most two minutes. The
`syncPending` field is gone. The full suite now has 704 passing tests.

### Defect fixed offline: typing stopped early

After the first character, the check before the next one failed. The program
reported "the focus moved" for five different causes: Logos not in front, no
focused element, another kind of element, or a move across or down.

**Likely cause, not proven:** the editor was still settling into place. Typing
began 51 ms after the press was recorded for note 02, but 364 ms after for note
01. Input from the owner at that moment cannot be ruled out.

The typing logic now:

1. Waits for one second in which the right editor is focused, empty and still.
   It gives up after eight seconds without typing.
2. Measures position from the note's own Add anchor row, so a shift of the whole
   panel is not a change of focus.
3. Pauses when the editor changes, without sending a key. It goes on only after
   half a second of calm, with the same verse and notebook, and exactly the text
   typed so far. It allows three pauses.
4. Stops at once if another app comes forward.
5. Names the exact check that failed, with positions where they matter.

This is not a second attempt: no character is ever sent twice.

The decisions now run apart from the screen reading, so tests replay a moving
editor through the same Swift code that runs live. 28 new tests cover it, and
the full suite has 732 passing tests. Eight protections were removed one at a
time, including a return to stopping at the first change, and the tests caught
all eight.

**Not proven offline:** that this was the cause, that the live editor settles within
these times, and that its text can be read back during a pause. If it cannot, the
tool stops as before. See the
[retest](#phase-3-retest-result).

## Phase 3 retest result

**PASS for one note, 2026-12-26.** This does not make Phase 3 a pass: its
ten-note criterion has not been met.

The owner recorded the review of request `2f0aa67d` in the new review dialog.
The partial note was already in the trash. The owner then approved one note:
John 3:16, text `LMCP-P3B-20261226-01 Typing retest. Safe to delete.`

| Check | Result |
|---|---|
| Request `8d995ffb` | `created`, 24.4 s including the dialog |
| Presses recorded | One |
| New notes | One: ID 5166 |
| Text | Exact, all 51 characters |
| Notebook and anchor | Test notebook; John 3:16 as a Reference, no text range |
| Older notes, other notebooks, blank notes | Unchanged |
| Logos and the read-only MCP | Both show the full note |
| Afterwards | Settings file removed, lock free, nothing unresolved, no writer process left |

### What the partial note's cause is, and is not, known to be

**Defect, certain.** The old typing loop took one position as soon as the empty
editor had focus, compared every later position with it in screen coordinates,
and treated any difference as final. It had no wait for the editor to settle, no
way to tell a redraw from a real change of focus, and one message for five
causes.

**Trigger, not proven.** The journal does not say which of the five checks
failed. A redraw or shift as the first character arrived fits the timing. In
the retest the blank note was found 55 ms after the press, as fast as in the
failed run (47 ms), and typing completed. That supports the explanation, but one
success is not proof.

**Why the tests missed it.** They replaced the whole helper with a fake whose
typing always behaved, so the real typing loop never ran offline. The rehearsal
build leaves typing out by design, and note 01 happened to succeed.

**Failure modes that remain**

- An app or person taking the front stops typing and leaves a partial note.
- An editor that does not settle, or a fourth pause, does the same.
- A character lost inside Logos is found only by the final exact comparison.
- Logos may change typed text, such as a Bible reference it links.
- A successful result does not say whether typing paused, so the retest cannot
  show whether the recovery path was used.

Each of these ends in `needs_review` and blocks further notes.

### Review dialog added

`review.js confirm` shows the findings in the same kind of system alert as note
approval. Only its **Mark as reviewed** button records the review. Cancel is the
default, and closing it or letting it expire after 30 minutes changes nothing.
Its answer cannot count as approval of a note. The typed code was later removed.

### Verification after the retest

- 735 tests pass, 145 of them for the writer. The writer's tests also pass with
  Node's own SQLite engine. Types pass.
- The creation, rehearsal and test helpers compile. The rehearsal helper refuses
  the press and typing commands.
- 13 protections were removed one at a time. The tests caught all 13. The
  independent review then found others the tests missed.
- The package has 129 files and none from the writer. The read-only MCP still
  offers its three tools.

### Remaining risks

- **Reliability is not established.** Three live runs have reached the press: two
  complete notes and one partial one.
- Only Romans 8:28 and John 3:16 were created. The longest text and special
  characters have not been typed live.
- Interruption after a press has been tested only offline.
- One Logos version, one Mac, one screen layout.
- Any program running as the owner could change the settings, the journal or the
  compiled helper. The controls guard against mistakes and an AI client, not
  against hostile local software.
- The owner still has to confirm that the exemption covers interface automation.

### State left in place

Writing is off. `~/Library/Application Support/logos-note-writer/` keeps the
request journal, the failed request's baseline of hashes, the empty lock file and
an evidence folder. None of it is in the repository.

## Independent review and fixes

A reviewer without the author's conclusions examined the code on 2026-12-26 and
found one blocker, five important and four minor problems. Each was confirmed by
a second check, by reproducing it or reading the code. All ten are fixed. **The
fixes were tested offline only.**

| # | Problem | Fix |
|---|---|---|
| 1, blocker | Typing could continue into another note opened at the same position | Before each character: same editor, intended verse, and only the typed text shown. Unreadable text no longer counts as empty |
| 2 | A program could pipe in the typed review code | The typed code is removed; only the dialog records a review |
| 3 | A failed cleanup could turn `created` into `refused` | Cleanup cannot change a verified result |
| 4 | A cancelled or disconnected request kept its dialog and could go on | It is refused until `armed`; its dialog closes |
| 5 | Turning writing off did not stop a waiting request | Checked again after the dialog and before the press, with version, process and account |
| 6 | No test proved that `armed` is on disk before the press | The fake checks it at every press, and a test kills the process during one |
| 7 | A note synced from another device could be named as the new one | The ID is recorded only after its place is checked; records are compared again before the press |
| 8 | A run could exceed the stated 90 seconds | 60 seconds to the press, three minutes at most, and stated so |
| 9 | Dialog text could pass for the tool's own words, or grow without limit | Quotes, a character count, no repeated spaces, and at most eight notes listed |
| 10 | An orphaned helper could still act on Logos | It checks for its parent before every action |

The decisions made right before a press, the meaning of its status and the
dialog's answer can now be tested without Logos. 39 variants, each with one
protection removed, are all caught. They cover eight of the nine test gaps
confirmed from the review; the ninth concerned the typed code, which is gone. An
unchanged control passes. The full suite has 788 passing tests, 198 of them for
the writer.

**Still open**

- The stricter typing checks have met the real editor once; see the
  [live check](#live-check-of-the-fixes).
- A note opened in the few milliseconds between a check and its key could still
  receive one character.
- That a cancelled dialog disappears from the screen has not been seen live. Its
  answer is ignored either way.
- How the tool reads Logos's elements, as opposed to what it decides from them,
  can be tested only live.

## Live check of the fixes

**PASS for one note, 2026-12-26**, with the owner's approval. John 3:16, exactly
100 characters: `LMCP-P3C-20261226-01 Live check of the tighter typing rules, one
hundred characters. Safe to delete.`

| Check | Result |
|---|---|
| Request `217d3bbd` | `created`, 24.9 s including the dialog; one press |
| New notes | One: ID 5167 |
| Text, notebook, anchor | Exact; test notebook; John 3:16 as a Reference, no text range |
| Older notes, other notebooks, blank notes | Unchanged |
| Logos and the read-only MCP | Both show the full note |
| Typing to final check | 7.5 s |
| Afterwards | Writing off, nothing unresolved, no writer process left |

**What it shows.** Logos does make typed text readable during the run. Otherwise
the tool would have stopped after about 26 characters.

**What it does not show.** The result does not say whether typing paused, so
recovery from a redraw is still proven only offline. Cancelling, disconnecting
and turning writing off mid-run were not tried live.

Of four live runs that reached the press, three gave complete notes. The one
partial note came before the typing fixes; two runs have passed since the first
fix, one of them with the current code. Phase 3's ten-note criterion is still
not met.

## Phase 3 experiment as approved, later withdrawn

**Question.** Does the finished writer create correct notes repeatedly?

Ten notes in `MCP Gate B 2026-12-26`, one at a time, through the writer's own
MCP server. Each needs the owner's click on Create note. Writing is turned on
only for the batch and only for that notebook.

| Note | Verse | Text after the marker `LMCP-P3-20261226-NN` |
|---|---|---|
| 01 | Romans 8:28 | Plain sentence |
| 02 | John 3:16 | Plain sentence |
| 03 | Genesis 1:1 | Plain sentence |
| 04 | Matthew 5:3 | Punctuation: `& < > " '` |
| 05 | Acts 2:42 | Plain sentence |
| 06 | 1 Corinthians 13:4 | Plain sentence |
| 07 | Ephesians 2:8 | Exactly 500 characters in total |
| 08 | Hebrews 11:1 | Plain sentence |
| 09 | James 1:5 | Digits and brackets |
| 10 | Revelation 21:4 | Plain sentence |

1. Take a full baseline. Start with one Notes panel in its own pane.
2. **Create note 01 alone.** Check the database, Logos and the read-only MCP
   before continuing.
3. Create notes 02 to 10, with the same checks after each.
4. Restart Logos once at the end and check all ten again.
5. Turn writing off and remove the settings file.

**Pass:** ten `created` results, exactly ten new notes, and every earlier record
unchanged. **Stop at the first** `needs_review`, unexpected refusal or unexpected
change. A dialog that expires or is cancelled creates nothing and may be repeated
once. Nothing is corrected or deleted automatically.

## Decisions for the owner

| Decision | Recommendation |
|---|---|
| Confirm every note on the Mac? | Yes, with no "always allow" option |
| Allowed notebooks at first | Only the test notebook |
| Block all new requests after an unclear result? | Yes, until reviewed |
| Body limit | 500 characters, one paragraph, ASCII |
| Exemption covers interface automation? | Owner to confirm before phase 5 |

## Alternatives not chosen

- **Add the tool to the existing server.** Simpler, but a configuration mistake
  could expose writing remotely.
- **Click the Reference row.** It works, but needs a pointer position and a
  dropdown that can go stale. Keep it only as evidence, not as a fallback.
- **Paste the body.** Faster, but overwrites the clipboard and was not tested.
- **Write to the database.** Ruled out: it bypasses Logos's sync and validation.
