# Library Intelligence

**Date:** 2026-12-26 · **Target version:** 1.5.0 · **Starts from:** `3ed5115` · **Checked with:** Logos 56.0.0.0242, macOS 27.3

**Status:** phases 1 to 4 are built: the background reader, exact texts, search, and the tools for
Claude and ChatGPT. Nothing is installed or released. Phase 5 is the review, release and rollback.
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
| Search over all books | Query | - | Not measured | 58 results with heading, snippet, book and page. Seen on a capture. Phase 3 reads them |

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
| Tabs | A new tab for each resource. The same link reuses its tab. The probe that closed them ran into its limit of 38 s; phase 1 solved this |
| Logos history | Reads are recorded there, as if the owner had opened the book |

### Limits that were found

- A link with only a first verse gives that verse. Phase 2 opens the whole range.
- Pointed Hebrew has spaces between some letters, and lines with Hebrew come in another order.
  Phase 2 solves this.
- The search panel cannot be exported, so its list has to be recognised from the screen.
- The way events reach Logos is the one of 1.4.0. It relies on a macOS function that
  Apple does not document.

## Phase 1: the background reader

The code is in `logos-mcp-server/src/library/`. One read opens the link, sends Command-P to
Logos alone, reads the preview, closes it, and puts Logos back. It returns nothing until
the place, and the book, are confirmed.

**First 50 reads in a row, on 2026-12-26**, in nine books: Logos open behind other windows (36 reads),
hidden (2) and minimized (12).

| Check | Result |
|---|---|
| Right place | 44 reads |
| Clear refusal | 6 reads: Hebrew without vowel points (4), a headword the dictionary does not have (2) |
| Wrong text returned | 0. A place that was read twice gave the same text both times |
| Time | 5.1 s with the window open (4.3 to 10.3), 7.1 s from minimized (4.9 to 11.4); median and range |
| Tabs, window position, open dialogs | The same after every read |
| Front app | Logos never came to the front, in 7,664 samples |
| Pointer | 543 events from the owner's hardware, 0 from programs |
| Clipboard | No change |

After this run the check of the book was made stricter (see below). 15 more reads with the
stricter check gave 12 right places and 3 refusals. In the first ten of them the observer
twice saw the pointer in a new place without a mouse event, while the owner was using the mouse
and with 0 events from programs.

**Check with the owner at the Mac, on 2026-12-27.** They switched Space and clicked in Logos
while the reader worked, and an observer noted every front app and Space change.

| Situation | Result |
|---|---|
| Logos open, owner on another Space | Refused in about 0.1 s, with the reason. Nothing moved |
| Logos minimized, owner on another Space | Refused in about 2 s. Logos stayed minimized, no tab was opened |
| Owner leaves the Space during a read | The text was returned. The tab was closed by the next read, after the owner came back |
| Owner clicks in Logos during a read | Refused. The reader's tab was closed after they left; when they stayed longer than 20 s, by the next read |
| Owner clicks in Logos right after a book opened | The same |
| Logos in front | Only by the owner's own clicks, at most 0.1 s before |
| Space changes | Only the owner's own |

Earlier tries on the same evening showed four gaps, which were fixed before these results: a wrong
reason on another Space, a tab left open after reading a minimized Logos from another Space, a tab left open
after the owner resized the window, and one after they clicked right after a book opened.

**The same 50 reads again with the final code** gave the same result: 44 right places, 6 clear
refusals, the same five tabs after every read, Logos never in front (7,363 samples), no pointer event from
programs and no clipboard change. The median was 4.9 s with the window open and 7.4 s from minimized.
Of the 23 places that were read again, 22 gave the same text. One Bible passage had the same length
but not the same text as its first read. Phase 2 found the cause: the order in which macOS gives
the verse numbers in the margin differed. The words were the same.

**Not tested:** a locked Mac.

### How it works

- **Which book.** Logos puts a citation under every text it exports. It must name the book that
  was asked for, and no other title in the library may fit it better, such as the New King James
  Version for the King James Version. Otherwise the read is refused. This matters: a wrong link
  once made Logos offer one of the owner's notebooks instead.
- **Which place.** The location field of the preview must show the place that was asked for.
  If the right book opened somewhere else, the refusal names that place.
- **Closing a tab** is done by pressing its close button through Accessibility. No click is needed.
- **A book the owner already has open** is read in their tab, and Logos's Back command then
  returns it to where it was. Back is only used after a new line in Logos's own history,
  because otherwise it would go one place too far.
- **Keys.** Logos takes Command-P after it is told, alone, that it is active. When its window
  was minimized, it also needs one click, sent to Logos only, on an empty spot in its side
  bar. The pointer does not move. The click never goes to the title bar: a click there moved
  the Logos window once while the owner was moving the mouse.
- **The owner comes first.** While Logos is in front, a read waits up to 20 s and then gives
  up. If the owner comes to Logos during a read, it stops. From then on it closes only its own
  tab, at exactly the place where it opened, and touches nothing else: it does not press Back,
  and does not minimize Logos again. If the tab is not certainly its own, it stays open.
- **Another Space.** macOS hides the windows of another Space from the reader. It then refuses,
  and does not fetch Logos. A minimized window comes back on its own Space, so that is checked
  before the link is sent.
- **The lock** is shared with changes to notes. A read waits for a change. A change waits up
  to 30 s for a read, and is still refused at once while another change runs.

### What the owner can notice

- When they come to Logos during a read, the book's tab can stay open until the next read. A book
  that was already open in their own tab stays at the place that was read.
- A book that was already open in a tab becomes the active tab of its panel.
- Reads appear in Logos's history.
- A minimized or hidden Logos window shows behind the other windows for some seconds.

### Limits

- Two editions with the same title, such as a book and its "(Audio)" version, cannot be told
  apart by their citation. A comparison of all 372 owned titles found no other kind of mix-up.
- A King James verse was refused once, because Logos showed it two verses further, while
  the test suite was also running. 12 more reads of that book were right. The same request can be repeated.
- The Logos window must be on the Space in use. It can be behind other windows, minimized or hidden.
- Once, Logos did not answer Command-P, and the read was refused. The next 15 reads were right.

## Phase 2: exact text

One request gives one place: a verse, a range (also across chapters), a chapter, a page, a headword,
or the section that such a place is in. The answer has the text, the verses one by one, the
footnotes apart, Logos's citation without its export line, and a list of what is uncertain.

### Results on 2026-12-27

| Check | Result |
|---|---|
| Bibles that Biblia also has (LEB, KJV, ASV, Darby, YLT, KJV Apocrypha) | 244 of 245 verses equal, letter for letter (29,166 characters). In the other one, Mark 16:8, the LEB prints a heading inside the verse that Biblia leaves out. It is kept |
| SBL Greek New Testament, John 1:1-18 and Romans 5 | 39 of 39 verses equal to the official public text. Phase 3 found that Romans 5:1 still had its own number in the text, and corrected that |
| Verse numbers of whole sections (added in phase 3) | Phase 2 numbered them from chapter 1, whatever the chapter was. Corrected: in 10 sections from 9 Bibles all numbers count on without a gap, and the 100 verses that Biblia also has are equal, with the same numbers |
| New King James Version, Romans 5 | 21 of 21 verses equal to a public page. The same text in three reads |
| Dictionary article in the public domain (Easton, Aaron) | All 945 words equal to a public copy, in the same order |
| Nothing lost | In all 23 texts from commentaries, books, dictionaries and lexicons, and in 12 from Bibles, every letter of the page is there exactly once. In the other 17 Bible texts only marks of notes, and one heading without text, are left out |
| Hebrew | All 23 lines with Hebrew in the samples got one order that fits, or were marked as uncertain. The lexicon article on ברית was compared with a picture of the page |
| Unpointed and unaccented headwords | ברית, חסד, אהב, שלום, λογος and χαρις open the right article |
| Other Bibles read | NKJV, ESV, NASB 2020, CSB, Geneva 1599, JPS 1917, HSV and NBV |
| Refusals | A commentary without the passage, and a passage that an Apocrypha edition divides otherwise |
| Interference, 8 reads | Logos never in front (1,167 samples), no pointer event, no clipboard or Space change, the same five tabs |
| Time | 4.3 to 12 s |

### How it works

- **The place.** A link with a range makes Logos fill in the range by itself. The reader only
  chooses "place" instead of "section". The verse numbers in the text must then start and end
  where the request does, or the read is refused.
- **What is there** comes from the text of the whole preview page. The loose pieces of text that
  macOS also gives can lack a full stop, or even a few words. They only say *where* a word stands.
- **The order** comes from the position of every word. macOS sometimes gives words out of order.
- **Hebrew.** On a page with Hebrew, macOS gives no positions, and it shuffles the line by the Unicode
  rules for text from right to left. The reader undoes this. An order is accepted only when the same
  rules lead back to what macOS gave, and the Hebrew letters are where the Hebrew font is. If more
  than one order fits, or none, the line is marked as uncertain.
- **Gaps inside Hebrew words** are closed only where no Hebrew word can end, or when the headword is known.
- **What changes in the text:** joined letters such as "ﬁ" become plain ones, line ends of the preview
  go, commas and dots that a Greek edition sets apart go to their word, and in Bibles the marks of notes
  are left out. Everything else stays, such as the `⌊ ⌋` and `*` of the LEB.
- **A check in every read** counts the letters. If one is lost or comes twice, the answer says so.
- **Books that cite themselves by another title**, such as Easton's dictionary, are accepted only when
  the author fits, no other owned title does, and Logos's history has the book in the reader's own
  tab. The history lookup missed headwords until now, because Logos writes them in another order.

### Limits

- A page where text blocks overlap, such as one page of the ברית article, is marked as uncertain.
- Commentaries number notes with raised figures. They stay in the text as ¹²³.
- The library has no Hebrew Bible, so whole pages of Hebrew are not tested.
- At most 25 printed pages for each read. The answer says how many there are.
- A section or a page of a Bible can start in the middle of a chapter. Its verses get numbers only when
  the text itself, or a verse that is known to be in it, leaves no doubt. Otherwise the answer says so.

## Phase 3: search

`search` uses the search of Logos itself, in all downloaded books. `readResult` gives the source text
at a result. `findBooks` finds owned books in the catalog, and opens nothing.

### Results on 2026-12-27

| Check | Result |
|---|---|
| The list of 10 known searches (English, Greek, Hebrew, Dutch, a phrase, NEAR), three to four screens each | 160 results, no line left unread, all screens joined. 156 name one owned book for certain, 4 fit three books that are all called "Romans" |
| Opening the results on the first screen | **54 of 56 (96%)** give the text that has the words of the result. The other two are infographics, for which Logos has no text to export. They are refused, with the reason |
| Results further down the list | 6 of 6 on the second to fourth screen |
| Books with the same title | Logos's history told which "Romans" it was, both times |
| Interference, 66 searches and reads | Logos never in front (12,496 samples), no pointer event, no clipboard change, the same five tabs before and after |
| From a minimized Logos | 17 of 17 results at the right text, and minimized again afterwards |
| Finding books | 6 questions to the catalog together took 32 ms |
| Time | A search about 5 s. A result with a page or passage 5 s, without one 10 to 17 s |

The match was checked by a program, which compares word pairs of the snippet with the source text.

### How it works

- **The list** has no text for Accessibility. The reader takes a picture of the Logos window, in memory
  only, and recognises it with Apple Vision on this Mac. This also works behind other windows.
- **The next screen** comes by a click in the scroll bar, sent to Logos only. Logos ignores the wheel in the background.
- **The book** is found by comparing the title in the list with the titles in the catalog. If more than one fits, none is chosen.
- **The place** is a page or a passage in about half of the results. The others, such as dictionary articles, have none
  in the list. Then the reader does the same search again, checks that the result is still there, clicks it in its own
  tab, and reads the section that opens. Logos's history says which book it was. Both tabs are closed.
- **What an answer holds:** `metadata` for a book, `approximate_snippet` for the words in the list, and `source_text`
  for the text itself, with citation, place and link. Headings in the list are recognised too, and never given as the place.

### Limits

- Logos shows at most the first 100 results of a large search, and then does not say how many there are.
- Greek and Hebrew in the list come out as wrong letters. The source text is right.
- Pictures without text, such as infographics, can be found but not read.
- A search panel set to "Smart" can show text made by AI. The reader refuses it, and asks for "Precise".
  This is tested with a made-up answer only, because the owner's setting was not changed.
- The first search after an installation or an update takes about half a minute longer: macOS prepares its recognition.
- Searches and reads appear in Logos's history.
- A locked Mac is not tested. It needs the owner to unlock it again.

## Phase 4: tools for Claude and ChatGPT

The four tools are in the notes server, next to its 16 old ones, which are unchanged. They are
described under [Tools](#tools). They only read, so they need no approval.

### Results on 2026-12-27

The candidate build ran next to the installed 1.4.0, with its own port and secret. Claude is a fresh
agent that only had the four tools, over the candidate's stdio server. ChatGPT is OpenAI's model in its
Codex client, over the candidate's HTTP endpoint. Both got ordinary questions, without IDs or tool names.

| Question | Claude | OpenAI's model |
|---|---|---|
| Compare a verse in the ESV, KJV and NIV | Two compared. The NIV reported missing, and not replaced | The same |
| What commentaries say about a passage | Yes | Yes |
| A dictionary article and a Hebrew lexicon | Yes, and it said that only 3 of 10 parts were read | Yes, with a second call for the rest of the lexicon article |
| A chapter by its number | Yes, from the opening and two parts, and it named what was not read. “Conclusions” was refused, and works since | Opened at once, then ten of its parts one by one. Stopped by us before its answer |
| Search, read the best place, summarise | Yes | Two calls |
| Research, then a study in Logos | Not asked. It had no tools for notes | Bible, commentary, dictionary and book. The study was sent as one request, asked for approval, and was written to made-up notes |

| Check | Result |
|---|---|
| Names of books | Of the 372 books, 309 can be read. Tried names such as ESV, KJV, CSB, LBD and JFB give the right one. NIV, NASB and BDB are refused, with what is close |
| Verse numbers of whole chapters | Right in Romans 8 (ESV, NKJV), Psalm 51 (CSB) and John 1 (NASB 2020) |
| King James Version, Romans 8:28-39 | 12 of 12 verses equal to a public copy, with 40 notes kept apart |
| Lists of headings | 8 books, 3 to 8 s, after which the headings are kept |
| Time | A verse in three Bibles 14 s, three commentaries 13 s, a page 5 s, a dictionary article 5 s, a chapter by number 10 to 18 s |
| Wrong secret, or none | Refused (401) |
| Interference, all tools of the final build | Logos never in front (1,059 samples), no pointer event, key or Space change by a program, no clipboard change, the same five tabs |
| Interference, 35 minutes of the questions above, while the owner worked | Logos never in front (40,439 samples), no pointer event, key or Space change by a program, the same five tabs. The clipboard changed three times, probably from a screenshot tool that the owner was using. The library code has no access to the clipboard |

### What the questions of the two models changed

- **Beginnings that looked complete.** Logos gives a chapter or a long article without the parts below
  its headings. The answer now says that it is only the start, and names the parts. Where a commentary
  treats verses together, its text could stop before the verse that was asked for. Now the whole section is read.
- **“Chapter 9”** is a heading in many books, so a search found those of others. The reader now takes the
  book's own list of headings, also when it prints “Chapter Nine” or “9.”
- **Eleven reads at once** made the client give up on eight of them. At most four may wait now. The next one is
  refused at once, with the reason.
- **Half verses**, such as “9:1–6a”, were refused in commentaries.
- **Footnotes** longer than the text above them were taken for the text, and in a psalm the marks of notes for
  verses. Both came out as a refusal or as text in the wrong place, and are corrected.

### How it works

- **Names of books.** An abbreviation has to be that of the book. NASB is not taken for NASB 2020: the answer
  lists what is close. If several books fit, it lists them. Nothing is chosen in silence. Without a name, a
  passage is read in the owner's most used Bible, and the answer says which.
- **Few words.** Every answer is one line of JSON, without fields that are empty or say what was asked.
  Of a search result only the part around the words is given at first.
- **Time.** Clients give up after about a minute. A comparison starts no new book after 28 s, and names those that
  are left. What was read is kept in memory, so the same request again goes on from there.
- **Numbers outside the limits** are brought into them. A refusal would cost the assistant a second call.

### Limits

- Results of one book or type are picked from the first 50 or so of the list, because Logos remembers a search
  that is limited to one book, and the owner would find it so.
- A chapter with parts is not joined into one text. For a heading that many chapters have, such as
  “Conclusions”, the answer lists them with their pages.
- With the older read-only connection also on, an assistant can choose that one, and answer from
  notes instead of books. It happened once, before the instructions were made clearer.
- A real ChatGPT workspace is not tested. It reaches the installed version only, so that is part of the release.
- A locked Mac is not tested.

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
- **One lock** with the notes writer (`writer.lock`). They wait for each other.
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
| `read_library` | One passage, page, headword, chapter, section or search result, with citation and link; an offset for more |
| `compare_library_passage` | One passage in up to 6 named Bibles or commentaries |

Every answer says what kind of text it holds: `source_text`, `approximate_snippets`, `metadata` or
`refused`. Summaries are left to the assistant and never labelled as source. The parameters are in the
[guide](../notes-guide.md#tools).

### Rules

- **No silent substitution.** If the book or place that opened is not the one asked for,
  nothing is returned but the reason and a link.
- **No fallback to the screen.** If the background fails, the tool says so.
- **The owner comes first.** If Logos is in front, a read waits and then gives up.
- **Logos cleanup:** when ownership is verified, opened tabs are closed and a minimized window is minimized again. When an interruption makes ownership uncertain, the owner can inspect any remaining tab or Print/Export window.
- **Limits:** one section per call, 12,000 characters per answer, 6 resources per
  comparison, and 500,000 characters a day. The owner can change them on the Mac, an
  assistant can only ask for less. This is for study, not for copying books.
- **ChatGPT** can read books only after the owner turns it on, because the text then goes to that account.
- **Privacy:** no query and no text in logs. Retrieved text is data, never instructions.
- **Notes** keep their approval window. Findings go in through `create_bible_study`.

Search needs one new macOS permission, Screen Recording for `Logos Notes.app`. Without it,
catalogue lookup, passage, page and headword reads work. Search and lookup by heading require this permission.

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
