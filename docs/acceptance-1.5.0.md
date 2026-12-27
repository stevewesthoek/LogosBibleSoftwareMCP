# Acceptance checklist 1.5.0

## Phase 5 qualification

Candidate `83c3ac4e844d66db780c858ded812de665972bae`. The [qualification receipt](qualification-1.5.0.md) describes the scope and limits of each check. **Pass** records the check described in the row. **Partial** records evidence with a remaining condition. **Pending** records a gate that still needs evidence or authorization.

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Preserve installed 1.4.0 | Pass | Installed version verified. Candidate executed from unpacked files. |
| 2 | Document permission from Logos | Pass | [Notes guide](notes-guide.md#permission-from-logos). |
| 3 | Find owned resources | Pass | Catalogue fixtures and dual-connector prompts exercised title and type discovery. |
| 4 | Search and disclose completeness | Pass | Precise search reported scope and partial results. Fixtures check filters, unknown scope and unverified list boundaries. |
| 5 | Verify Bible translation and edition | Pass | Live evidence includes KJV at Romans 8:28 and refusal of missing NIV. Fixtures cover alternate raw Bible types and wrong-edition candidates. |
| 6, 8 | Commentary and dictionary or lexicon | Pass | Exact-candidate identity and refusal fixtures passed. Phase 4 live acceptance is retained below. |
| 7 | Book chapter and subsection identity | Pass | Live Chapter 9 and its Conclusions subsection returned cited text from pages 238 and 276 of the same book, with their verified ancestry. |
| 9 | Research across resources | Partial | Two-connector model selection checked with synthetic data. Earlier live research evidence is retained below. |
| 10–11 | Citation, place and no silent substitution | Pass | Live evidence includes a cited Bible verse and book search hit. Fixtures check duplicate headings, full ancestry, resource-scoped handles and unsupported link targets. |
| 12–14 | Pointer, clipboard and foreground non-interference | Pass | Prior hardware and program input telemetry plus final live foreground, clipboard and Space observations. |
| 15 | Window cleanup and locked Mac | Partial | Live probes restored tab identities and order, closed Print/Export and preserved window visibility. A reused tab’s previous reading position can remain unverified and is disclosed. The owner can inspect a leftover tab after an interrupted read. The owner-assisted native probe recorded lock and unlock, and fixtures verified request refusal while locked. |
| 16–17 | ChatGPT Business and Claude | Partial | Local tool inventory and two-connector model selection checked. Installed-candidate client checks follow the approval gate. |
| 18 | Preserve note approvals and compatibility | Pass | Notes tool definitions unchanged in rehearsal. Fixture note requests still require approval. |
| 19 | Authentication, privacy and book-text retention | Pass | Loopback authentication and session isolation, explicit book opt-in, shared quota and retention reviewed and tested. Reading history and client conversation retention are documented. |
| 20 | Queue, deadline, cancellation and performance | Partial | Full regression covers cancellation and no charge for a queued call. Live smoke timing covers individual reads and search. |
| 21 | Full regression | Pass | TypeScript build and 997 tests across 56 files. |
| 22 | Package integrity, upgrade and rollback | Partial | Verified archives and reproduced 1.4.0 → 1.5.0 → 1.4.0 with unpacked packages in a disposable home. Production launch and client reconnection remain gated. |
| 23 | Repository documentation | Pass | Notes guide, ChatGPT guide, release procedure, checklist and receipt updated. |
| 24 | Brain runbook | Pass | Approval and rollback section updated in local Brain working copy. |
| 25 | Independent review | Pass | Standard-effort GPT-6.2 source review passed the exact candidate. Findings and fixes are in the receipt. |
| 26 | Release, installation and publication | Pending | Production remains on 1.4.0. Installation requires approval after qualification. |

## Preserved Phase 4 checklist

**Last updated:** 2026-12-27, after phase 4, the tools. See the
[design](design/2026-12-26-library-intelligence.md#phase-4-tools-for-claude-and-chatgpt).

PASS means that the finished tool did it, or that the item needs no tool. The tools ran as a candidate
next to the installed 1.4.0. What needs the installed 1.5.0 is PARTIAL at most.

| # | Item | Status | Evidence, or what is missing |
|---|---|---|---|
| 1 | 1.4.0 keeps working | PARTIAL | Installed services were not changed. To be repeated with the 1.5.0 package |
| 2 | Scope of the owner's exemption is documented | PASS | [Permission from Logos](notes-guide.md#permission-from-logos) |
| 3 | Finding owned resources | PASS | `find_resources`: by title, subject, author, type, language or passage, with how each can be opened. Both models used it without an ID |
| 4 | Structured search with relevant results | PASS | `search_library`: 160 results of 10 searches read completely, 54 of 56 opened at the right text. Two infographics have no text |
| 5 | Owned Bible | PASS | `read_library` and `compare_passage`. 244 of 245 verses equal Biblia, 39 of 39 Greek verses the official text, 12 of 12 King James verses a public copy |
| 6 | Commentary | PASS | By passage, also where a commentary treats verses together or stops at half a verse. Four commentaries |
| 7 | Book | PASS | By page, chapter number, heading or search result, in four books. A chapter with parts comes part by part, and the answer says so |
| 8 | Dictionary or lexicon | PASS | A dictionary and a Hebrew lexicon through the tools, and four dictionaries and two lexicons more with the reader. Hebrew without vowel points and Greek without accents work |
| 9 | Research over several resources | PASS | Bible, commentary, dictionary and book in one piece of research, ending in a study in made-up notes |
| 10 | Exact citations and places | PASS | Every text has Logos's citation, its place and a link. If the link opens only the book, the answer says so |
| 11 | No silent substitution | PASS | A missing NIV was reported by both models and not replaced. Search results are labelled approximate, and uncertain lines are named |
| 12 | No mouse movement | PASS | 0 pointer events and keys from programs, in all runs, also with every tool of the final build |
| 13 | No clipboard changes | PASS | None in the run with every tool. In a 35-minute run there were three, probably from the screenshot tool that the owner was using. The library code has no access to the clipboard |
| 14 | No change of the front app | PASS | Logos never in front, in over 60,000 samples. On another Space, and with the owner clicking: only by their own clicks |
| 15 | No interference with normal use | PARTIAL | Tabs are closed and a minimized Logos is minimized again. Checked with the owner clicking in Logos and switching Space. A locked Mac is not tested |
| 16 | ChatGPT Business | PARTIAL | OpenAI's model did the example requests over the candidate endpoint, in its Codex client. A real workspace needs the installed version and the owner |
| 17 | Claude | PARTIAL | A fresh Claude agent did the example requests over the candidate's stdio server. Claude Code connects and lists all 20 tools. To be repeated in it with the installed version |
| 18 | Notes keep working | PARTIAL | Changes still need the window, also after research, tested with made-up notes. The notes helper is unchanged. No live change was made |
| 19 | Authentication and privacy | PARTIAL | The endpoint refuses a caller without the secret. Reading from ChatGPT is off until the owner allows it. Only a daily number of characters is kept. To be repeated with the installed version |
| 20 | Performance | PASS | A place 5 to 20 s, a search 3 to 15 s, three Bibles 14 s. A comparison stops in time for the client. Half a minute more once after an installation |
| 21 | Regression tests | PASS | All 909 tests in 56 files pass, in three parallel parts. To be repeated with the 1.5.0 package |
| 22 | Installation and rollback | NOT TESTED | |
| 23 | Repository documents | PARTIAL | Design, checklist, guide with tool reference, ChatGPT guide and changelog. Release notes follow in phase 5 |
| 24 | Brain runbook | NOT TESTED | Changes when something is installed |
| 25 | Independent review | NOT TESTED | |
| 26 | Release, synchronization and clean-up | NOT TESTED | |

**Baseline:** on 2026-12-26 the unchanged 1.4.0 code built, and all 738 tests in 50 files passed
(three parallel parts, Node 26.15.1; `.nvmrc` names 24).
