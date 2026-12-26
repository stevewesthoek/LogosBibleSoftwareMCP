# Acceptance checklist 1.5.0

**Last updated:** 2026-12-26, after the feasibility check. See the
[design](design/2026-12-26-library-intelligence.md).

PASS means that the finished tool did it, or that the item needs no tool. A probe that
worked counts as PARTIAL at most.

| # | Item | Status | Evidence, or what is missing |
|---|---|---|---|
| 1 | 1.4.0 keeps working | PARTIAL | Installed services were not changed. To be repeated with the 1.5.0 package |
| 2 | Scope of the owner's exemption is documented | PASS | [Permission from Logos](notes-guide.md#permission-from-logos) |
| 3 | Finding owned resources | PARTIAL | Catalog tools exist in the study server. Not offered to ChatGPT |
| 4 | Structured search with relevant results | PARTIAL | 58 results seen in the background. No parser yet |
| 5 | Owned Bible | PARTIAL | Probe: two Bibles and a Greek New Testament; 0 differences in the LEB sample |
| 6 | Commentary | PARTIAL | Probe: two commentaries |
| 7 | Book | PARTIAL | Probe: one section of 7 pages, opened by page |
| 8 | Dictionary or lexicon | PARTIAL | Probe: one dictionary, one Hebrew lexicon |
| 9 | Research over several resources | NOT TESTED | |
| 10 | Exact citations and places | PARTIAL | Logos's citation and location were read. Direct links not checked |
| 11 | No silent substitution | PARTIAL | A probe mixed two panels once. The chosen route checks the place; the book check is not built |
| 12 | No mouse movement | PARTIAL | The probes do not move it. Needs a run with the owner's hands off |
| 13 | No clipboard changes | PARTIAL | None on the chosen route |
| 14 | No change of the front app | PARTIAL | None in the reads. Once during clean-up, cause not proven |
| 15 | No interference with normal use | PARTIAL | Tabs stayed open, their clean-up did not finish, and a minimized Logos came back |
| 16 | ChatGPT Business | NOT TESTED | |
| 17 | Claude | NOT TESTED | |
| 18 | Notes keep working | NOT TESTED | No change was made to them |
| 19 | Authentication and privacy | NOT TESTED | Design only |
| 20 | Performance | PARTIAL | 4.5 to 12.4 s for each read |
| 21 | Regression tests | PARTIAL | See the baseline below. To be repeated with the new code |
| 22 | Installation and rollback | NOT TESTED | |
| 23 | Repository documents | PARTIAL | Design, checklist and permission. The guide follows with the tools |
| 24 | Brain runbook | NOT TESTED | Changes when something is installed |
| 25 | Independent review | NOT TESTED | |
| 26 | Release, synchronization and clean-up | NOT TESTED | |

**Baseline:** on 2026-12-26 the unchanged 1.4.0 code built, and all 738 tests in 50 files passed
(three parallel parts, Node 26.15.1; `.nvmrc` names 24).
