# Read/write release roadmap

**Date:** 2026-12-26 · **Target version:** 1.3.0 · **Starts from:** `d785397`

New tools are added and none is removed or changed, so by the repository's
versioning this is a minor release.

## Where it starts

| Area | Today | Missing |
|---|---|---|
| Notebooks | None | List, read, create, rename, delete |
| Notes | Search by text, passage and notebook; create one restricted verse note | Read one in full, update, move, delete, unanchored notes, passages, normal text |
| Batches | None | One approval for a whole study, progress, recovery |
| Claude Code | Study server, and the writer in one worktree | One server for reading and writing notes |
| ChatGPT, personal and Business | Three read-only tools through one local provider | A separate, authenticated way to request changes |
| Package | Writer left out | Included, and off until the owner turns it on |

## How changes are made

Logos offers no public interface for notes. Changes go through the Logos app's
own controls. The database is only read, to find the target and to check the
result.

1. A client submits a **manifest**: an ordered list of notebook and note changes.
2. The owner approves the exact manifest once, in a window on this Mac. Deletions
   get their own window that names what is affected.
3. Changes run one at a time, under one lock, each recorded before and after.
4. Each result is compared with the approved content in the database.
5. The first doubtful result stops the batch. It is never repeated blindly.

## Batches of work and acceptance criteria

| # | Work | Done when |
|---|---|---|
| 1 | Reading | Notebooks and notes can be listed, searched and read in full by a stable ID; duplicate names are reported; tests pass |
| 2 | Changes | Each of the seven operations has a tool, resolves its target by ID, and is refused if the target changed since approval |
| 3 | Text | Paragraphs, long text, straight and curly quotes, Unicode and Bible references are saved exactly, or the result says what differs |
| 4 | Studies | One approval creates a notebook with several notes; progress can be read; an interrupted batch resumes without repeating a doubtful step |
| 5 | Clients | Claude Code uses it directly. ChatGPT uses a separate endpoint that needs a secret, and cannot approve anything |
| 6 | Live acceptance | Each operation passes once in Logos on disposable content, plus one small study and one refused or interrupted case |
| 7 | Release | Full tests, types, helper builds and package check pass; documentation, changelog and version are ready; privacy scan is clean |

## Fixed rules

- No writes to the Logos databases.
- No change without the owner's approval on this Mac.
- Deleting uses the Logos trash. Nothing is removed permanently.
- The two read-only ChatGPT connections keep working unchanged.
- Existing study content is never used for testing.

## Results

| # | Result |
|---|---|
| 1 | Passed |
| 2 | Passed. Each of the seven operations also worked in Logos |
| 3 | Passed, up to 6,905 characters in Logos. Two spaces in a row are refused, because Logos changes them |
| 4 | Passed in Logos, including a study that stopped halfway, was reviewed and then continued without duplicates |
| 5 | Claude Code's registered command passed with the installed release. ChatGPT Business passed live, see below. Personal ChatGPT was not tested |
| 6 | Passed on 2026-12-26 on throwaway content, all of it now in the Logos trash. No other note or notebook changed |
| 7 | Passed: 726 tests, types, helpers, package, extension and privacy scan |

### ChatGPT Business, live on 2026-12-26

Done from a real Business workspace with the published version, on throwaway
content that is now in the Logos trash. No other note or notebook changed.

| Check | Result |
|---|---|
| List notebooks, preview changes, read a note | Passed |
| Create a notebook and a note of three paragraphs on Romans 8:28, with Greek, Hebrew and an emoji | Passed. The text was saved exactly |
| Move a notebook to the trash | Passed. ChatGPT asked its own question first |
| **Cancel** in the window | Passed. Refused as `declined`, nothing changed. A script pressed the button |
| `logos-notes chatgpt off` | Passed. Refused, nothing changed |
| Mouse moved after approving | Stopped twice before the change. The request after one of them also stopped, because a menu was still open; the next one worked |

A batch of three deletions, sent with Claude Code's registered command, stopped
after two because Logos was slow to show the third notebook. The same request sent
again did only the third.

### Defects found

An independent review found ten defects, all corrected. The live acceptance found one
more: Logos discards an empty note without an anchor when its panel closes. Installing
the package showed that the study server did not start through npm's link. Both are
fixed and have tests.
