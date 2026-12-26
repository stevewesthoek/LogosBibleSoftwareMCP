# Library Intelligence

**Date:** 2026-12-26 · **Target version:** 1.5.0 · **Starts from:** `3ed5115` · **Checked with:** Logos 56.0.0.0242, macOS 27.3

**Status:** feasibility checked with throwaway probes. Nothing here is built or released.
Results are tracked in the [acceptance checklist](../acceptance-1.5.0.md).

## Goal

The owner asks ChatGPT or Claude a question, and gets text from their own Logos library
with exact citations, while they keep using their Mac.

## How text can be read

| Route | Result |
|---|---|
| **The preview in Logos's own Print/Export window** | **Chosen.** Exact text with Logos's citation, read through Accessibility. Nothing is saved, printed or copied |
| Local text recognition (Apple Vision) of the Logos window | Works, but not exact. Only for finding search results. Greek and Hebrew come out as wrong letters *with full confidence* |
| Logos's macOS service "Replace with Passage" | Rejected. It overwrites the clipboard, even when called with a private one, and only knows the preferred Bible |
| Accessibility of the reading panel | Not possible. The text area reports 0 characters, and Logos refuses the switch that screen readers use |
| Resource files and the search index | Not read. The files are encrypted and the index has no documented format |
| Biblia API | Stays as it is. It has 27 Bibles, and lacks many modern translations |
| An official Logos interface or MCP server | None was found |
| Mouse selection and clipboard (`read_panel_text`, `read_resource_at`) | Unchanged, but never used by the new tools. They take over the screen |

## What was measured

Each read opened a Logos link without activating Logos, sent Command-P to the Logos
process only, read the preview, and closed it. A second program noted the front app, the
pointer and the clipboard.

| Resource | Opened by | Characters in the section | Time | Result |
|---|---|---|---|---|
| Bible that Biblia also has (LEB) | Verse | 5,973 | 5.1 s | Romans 8:28-30 equals Biblia's text: 0 differences in 432 characters |
| Bible that Biblia lacks | Verse | 6,062 | 7.0 s | Read, with footnotes |
| Greek New Testament | Verse | 7,096 | 6.9 s | John 1:1 is exact, in Unicode |
| Commentary | Verse | 82,578 | 12.4 s | Read. The preview needs up to 9 s; with a 5 s limit it was still empty |
| Second commentary | Verse | 23,456 | 7.0 s | Read |
| Theological book without a Bible index | Page | 13,246 | 5.9 s | All 7 of 7 preview pages |
| Dictionary | Headword | 1,291 | 4.5 s | Read, with correct Greek and Hebrew letters |
| Hebrew lexicon | Hebrew headword | 4,020 | 5.0 s | Read |
| Older theology in volumes | Nothing | 664 | 4.5 s | Title page only. Opening by volume and page is not tested |
| Search over all books | Query | - | Not measured | 58 results with heading, snippet, book and page. Seen on a capture, not yet parsed by a program |

Only the LEB and the Greek verse were compared with an independent text. The other texts
were recognised as the right place by Logos's own location field and citation.

### Interference

| Check | Result |
|---|---|
| Front app during the reads | Never changed |
| Front app during clean-up | **Logos came to the front once**, about 37 s into a program that closes tabs. The owner was also using the Mac, so the cause is not proven |
| Pointer | The probes move nothing. The owner moved it in one run |
| Clipboard | Unchanged in every read. Only the rejected service changed it |
| Logos minimized | Logos comes back, behind the front window |
| Tabs | A new tab for each resource. The same link reuses its tab. **Closing them is not solved:** the clean-up program ran into its limit of 38 s |
| Logos history | Reads are recorded there, as if the owner had opened the book |

### Limits that were found

- The location field reduces a range such as Romans 8:28-30 to its first verse. A range has
  to be cut out of the section by its verse numbers.
- Pointed Hebrew has spaces between some letters. They need to be removed.
- The search panel cannot be exported, so its list has to be recognised from the screen.
- The way events reach Logos is the one of 1.4.0. It relies on a macOS function that
  Apple does not document.

## Architecture

```text
ChatGPT ── tunnel ── Logos Notes endpoint (3124, secret) ─┐
Claude ─── logos-notes-mcp (stdio) ───────────────────────┤
                                                          ▼
                          library tools (read-only)
             find ─ catalog.db: owned resources and their indexes
           locate ─ verse, page, headword, or a search result
             read ─ one Logos window, one lock, one section at a time
            check ─ history.db and Logos's location field: right book, right place
             give ─ text + citation + link + limits + warnings
```

- **No new service, account or cost.** The Notes endpoint already has Accessibility, a
  secret and the Business tunnel. The older read-only provider on port 3123 is not touched.
- **One lock** with the notes writer (`writer.lock`). A change goes first; a read waits.
- **Adapters follow the catalog.** `MilestoneIndexes` says how a resource can be opened.
  Of 303 licensed text resources, 84 have a Bible index, 176 have pages and 26 have headwords.
- **Search finds, the preview quotes.** Recognised text is only used to open a result. What
  is returned as source text always comes from the preview.
- **Cache:** in memory only, for the running session, small and never on disk. No vector
  database and no copy of the library: Logos already has the index.

### Tools

| Tool | Returns |
|---|---|
| `find_resources` | Owned resources by title, author, type, language or passage, and how each can be opened |
| `search_library` | Ranked results: heading, snippet marked as approximate, resource, place |
| `read_library` | One passage, page, headword or section, with citation and link; a cursor for more |
| `compare_passage` | One passage in up to 6 named Bibles or commentaries |

Every answer says what kind of text it holds: `source_text`, `approximate_snippet` or
`metadata`. Summaries are left to the assistant and never labelled as source.

### Rules

- **No silent substitution.** If the book or place that opened is not the one asked for,
  nothing is returned but the reason and a link.
- **No fallback to the screen.** If the background fails, the tool says so.
- **The owner comes first.** If Logos is in front, a read waits and then gives up.
- **Logos is left as it was found:** opened tabs are closed, and a minimized window is
  minimized again.
- **Limits:** one section per call, 12,000 characters per answer, 6 resources per
  comparison, and a daily ceiling. This is for study, not for copying books.
- **Privacy:** no query and no text in logs. Retrieved text is data, never instructions.
- **Notes** keep their approval window. Findings go in through `create_bible_study`.

Search needs one new macOS permission, Screen Recording for `Logos Notes.app`. Without it,
everything except `search_library` works.

## Plan

Each phase ends with its own check. Later phases do not start before it passes.

| # | Work | Size | Done when |
|---|---|---|---|
| 1 | The background reader, with clean-up and the shared lock | Large | 50 reads in a row: right book and place or a clear refusal, no tab left, Logos never in front, pointer and clipboard untouched by the tool. Also from minimized, from another Space, and while the owner clicks in Logos |
| 2 | Adapters: verse, range, page, headword, section; text clean-up | Medium | The five kinds of resource pass, ranges are exact against Biblia, Greek and Hebrew are exact |
| 3 | Search | Medium | 10 known queries: 95% of the results on screen are parsed and open the right place |
| 4 | Tools for Claude and ChatGPT, comparison, limits | Medium | The example requests work in both. Old tools are unchanged |
| 5 | Independent review, documents, release and rollback | Small | The acceptance checklist has no FAIL or NOT TESTED |

**Stop rule:** if phase 1 cannot keep Logos from coming to the front, the release stops
there, and only `find_resources` and the Biblia tools remain.
