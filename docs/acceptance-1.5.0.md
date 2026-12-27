# Acceptance checklist 1.5.0

**Last updated:** 2026-12-27, after phase 3, search. See the
[design](design/2026-12-26-library-intelligence.md#phase-3-search).

PASS means that the finished tool did it, or that the item needs no tool. A probe, or the
reader without its tools, counts as PARTIAL at most.

| # | Item | Status | Evidence, or what is missing |
|---|---|---|---|
| 1 | 1.4.0 keeps working | PARTIAL | Installed services were not changed. To be repeated with the 1.5.0 package |
| 2 | Scope of the owner's exemption is documented | PASS | [Permission from Logos](notes-guide.md#permission-from-logos) |
| 3 | Finding owned resources | PARTIAL | By title, subject, author, type, language or passage, with how each can be opened. Not yet a tool |
| 4 | Structured search with relevant results | PARTIAL | 160 results of 10 searches read completely. 54 of 56 results opened at the right text; two infographics have none. Not yet a tool |
| 5 | Owned Bible | PARTIAL | Reader: 15 Bibles. 244 of 245 verses equal Biblia, 39 of 39 Greek verses the official text |
| 6 | Commentary | PARTIAL | Reader: four commentaries, one with Hebrew |
| 7 | Book | PARTIAL | Reader: pages, and a whole section, of one book |
| 8 | Dictionary or lexicon | PARTIAL | Reader: five dictionaries, three lexicons. Hebrew without vowel points and Greek without accents work |
| 9 | Research over several resources | NOT TESTED | |
| 10 | Exact citations and places | PARTIAL | Every text comes with Logos's citation, place and link. Phase 3 corrected the verse numbers of whole sections, which phase 2 had wrong. Not yet through a tool |
| 11 | No silent substitution | PARTIAL | The reader checks the book, the place and the verse numbers, and marks what is uncertain. A search never chooses between books with the same title, and never gives recognised words as source text |
| 12 | No mouse movement | PARTIAL | 58 reads, and 66 searches and reads: 0 pointer events from programs. To be repeated with the tools |
| 13 | No clipboard changes | PARTIAL | 58 reads, and 66 searches and reads: none. To be repeated with the tools |
| 14 | No change of the front app | PARTIAL | 58 reads, and 66 searches and reads: Logos never in front. On another Space, and with the owner clicking: only by their own clicks |
| 15 | No interference with normal use | PARTIAL | Tabs are closed and a minimized Logos is minimized again. Checked with the owner clicking in Logos and switching Space. A locked Mac is not tested |
| 16 | ChatGPT Business | NOT TESTED | |
| 17 | Claude | NOT TESTED | |
| 18 | Notes keep working | NOT TESTED | They now wait up to 30 s for a read. Unit tests pass, and the notes helper is unchanged. No live change was made |
| 19 | Authentication and privacy | NOT TESTED | Design only |
| 20 | Performance | PARTIAL | 4.3 to 15 s for a read, about 5 s for a search, up to 17 s for a result without a page. Half a minute more once after an installation |
| 21 | Regression tests | PARTIAL | All 851 tests pass with search. To be repeated with the 1.5.0 package |
| 22 | Installation and rollback | NOT TESTED | |
| 23 | Repository documents | PARTIAL | Design, checklist and permission. The guide follows with the tools |
| 24 | Brain runbook | NOT TESTED | Changes when something is installed |
| 25 | Independent review | NOT TESTED | |
| 26 | Release, synchronization and clean-up | NOT TESTED | |

**Baseline:** on 2026-12-26 the unchanged 1.4.0 code built, and all 738 tests in 50 files passed
(three parallel parts, Node 26.15.1; `.nvmrc` names 24).
