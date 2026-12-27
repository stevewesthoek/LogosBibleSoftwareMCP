# Acceptance checklist 1.5.0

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
