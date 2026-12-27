# Acceptance checklist 1.5.0

**Last updated:** 2026-12-27, after phase 1, the background reader. See the
[design](design/2026-12-26-library-intelligence.md#phase-1-the-background-reader).

PASS means that the finished tool did it, or that the item needs no tool. A probe, or the
reader without its tools, counts as PARTIAL at most.

| # | Item | Status | Evidence, or what is missing |
|---|---|---|---|
| 1 | 1.4.0 keeps working | PARTIAL | Installed services were not changed. To be repeated with the 1.5.0 package |
| 2 | Scope of the owner's exemption is documented | PASS | [Permission from Logos](notes-guide.md#permission-from-logos) |
| 3 | Finding owned resources | PARTIAL | Catalog tools exist in the study server. Not offered to ChatGPT |
| 4 | Structured search with relevant results | PARTIAL | 58 results seen in the background. No parser yet |
| 5 | Owned Bible | PARTIAL | Reader: four Bibles and a Greek New Testament. Probe: 0 differences in the LEB sample |
| 6 | Commentary | PARTIAL | Reader: two commentaries |
| 7 | Book | PARTIAL | Reader: three pages of one book |
| 8 | Dictionary or lexicon | PARTIAL | Reader: one dictionary, one Hebrew lexicon. Hebrew without vowel points is refused |
| 9 | Research over several resources | NOT TESTED | |
| 10 | Exact citations and places | PARTIAL | Logos's citation and location were read. Direct links not checked |
| 11 | No silent substitution | PARTIAL | The reader checks the place and the book, and returned no wrong text in two runs of 50. One repeated passage differed from its first read, not explained |
| 12 | No mouse movement | PARTIAL | 50 reads: 0 pointer events from programs. To be repeated with the tools |
| 13 | No clipboard changes | PARTIAL | 50 reads: none. To be repeated with the tools |
| 14 | No change of the front app | PARTIAL | 50 reads: Logos never in front. On another Space, and with the owner clicking: only by their own clicks |
| 15 | No interference with normal use | PARTIAL | Tabs are closed and a minimized Logos is minimized again. Checked with the owner clicking in Logos and switching Space. A locked Mac is not tested |
| 16 | ChatGPT Business | NOT TESTED | |
| 17 | Claude | NOT TESTED | |
| 18 | Notes keep working | NOT TESTED | They now wait up to 30 s for a read. Unit tests pass, and the notes helper is unchanged. No live change was made |
| 19 | Authentication and privacy | NOT TESTED | Design only |
| 20 | Performance | PARTIAL | 4.3 to 11.4 s for each read |
| 21 | Regression tests | PARTIAL | All 770 tests pass with the reader. To be repeated with the 1.5.0 package |
| 22 | Installation and rollback | NOT TESTED | |
| 23 | Repository documents | PARTIAL | Design, checklist and permission. The guide follows with the tools |
| 24 | Brain runbook | NOT TESTED | Changes when something is installed |
| 25 | Independent review | NOT TESTED | |
| 26 | Release, synchronization and clean-up | NOT TESTED | |

**Baseline:** on 2026-12-26 the unchanged 1.4.0 code built, and all 738 tests in 50 files passed
(three parallel parts, Node 26.15.1; `.nvmrc` names 24).
