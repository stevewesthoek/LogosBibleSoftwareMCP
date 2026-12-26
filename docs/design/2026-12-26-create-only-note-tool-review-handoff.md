# Independent review handoff: create-only Logos note tool

**For:** GPT-6.2 at Extra High reasoning effort. Review only; do not fix.

**Goal.** Final acceptance. Confirm that findings F01 to F04 from the review of
commit `f3b149c` are fixed without new defects, and decide whether the tool is
safe enough for supervised use on the owner's Mac.

**Start with** `git diff f3b149c -- logos-mcp-server`, the
[dispositions](2026-12-26-create-only-note-tool-design.md#second-independent-review)
and the [activation guide](../logos-note-writer-guide.md).

**Scope.** `logos-mcp-server/src/writer/`, `logos-mcp-server/tests/writer/`, the
`files` entry in `logos-mcp-server/package.json`, and the
[design](2026-12-26-create-only-note-tool-design.md). Everything is on branch
`codex/logos-write-feasibility-preflight`, after commit `be14282`. The study
server is out of scope, except to confirm that it cannot reach the writer.

**Read the code before the design.** The design contains the author's claims.
Test them.

## What the tool must guarantee

1. No note without a person's click on this Mac for that exact note.
2. New note is pressed at most once per request, also after a crash, timeout,
   disconnect or two simultaneous requests.
3. `refused` means no note exists. Any doubt gives `needs_review`, which blocks
   new requests until a person clicks in the review dialog.
4. Text goes only into the new note.
5. Existing notes and notebooks are not changed. The database is only read.
6. Off by default, local only, not published, and separate from the study server.

## Current state

- Six live runs reached the press: four complete notes, two partial ones. Both
  partial notes were caught and nothing was retried. See
  [Qualification and readiness](2026-12-26-create-only-note-tool-design.md#qualification-and-readiness).
- A first review found ten problems, and yours four more. All are fixed.
- One live note of 469 characters passed after the fixes for F01 to F04, and its
  duplicate was refused. The fixes change checks before the press, the accepted
  text and the dialog's layout. In the Swift helper only the list of allowed
  characters changed.
- The owner has reviewed both partial notes' requests, so none is unresolved on
  their Mac. The owner has accepted the release and turned the tool on, in one
  worktree and for one test notebook.

## Where to look hardest

| Area | Question |
|---|---|
| `ui-helper.ts`, `Typist` and `typeBody` | Can a key still reach another note or field? Are pausing and going on safe? Is an unreadable value ever taken as fine? |
| `ui-helper.ts`, `boundary` and `freshPanel` | What can change between the last look and the press? Can the wrong tab be closed? |
| `create-note.ts` | Is any path able to report `refused` after a press? Are the checks after approval complete and in the right order? |
| `create-note.ts`, `lastLook` | Does it cover everything that can change after the dialog? Is anything slow left between it and the press? |
| `create-note.ts`, `ALLOWED_TEXT`, `findBibleReference` | Can allowed text still be rewritten or linked by Logos or macOS? |
| `journal.ts` | Crash windows, a damaged file, the lock and its child process |
| `approval.ts`, `review.ts` | Can a dialog mislead, or be answered by a program? |
| `swift-build.ts` | Is trusting a cached helper in the user's cache folder acceptable? |
| Tests | Which protections could be removed without a test failing? |

## Known limits, not findings by themselves

- Reading Logos's interface can be tested only live. The decisions made from it
  are tested offline.
- One character could go astray if another note is opened within milliseconds.
- Software running as the same user is outside the security boundary.
- Not seen live: a cancelled dialog disappearing.
- The owner states that their Logos exemption covers interface automation. A
  review cannot settle that.

## Rules for the reviewer

- No live runs. Do not open, control or query Logos, and do not start the writer,
  rehearsal or review commands against the real home folder.
- Do not read or change the owner's Logos data or the tool's private folder.
- Work on a copy. Do not push, publish or deploy.

## Checks

From `logos-mcp-server`:

```bash
npx tsc --noEmit
npx vitest run
LOGOS_SQLITE_ENGINE=node npx vitest run
npm run build
npm pack --dry-run
```

Expected: 835 tests pass on both engines, and the package lists no
`dist/writer` file. The writer's 245 tests use fakes and temporary folders, and
compile the Swift programs on macOS.

## Wanted back

Findings by severity, each with file, line, the sequence that goes wrong and the
smallest fix. Then a verdict on each guarantee, weak tests, wrong claims in the
design, and one decision: ready for supervised use, ready after named fixes, or
not ready.
