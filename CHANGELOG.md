# Changelog

## 1.5.0 - not released

An AI assistant can read the books you own in Logos, while you keep using your Mac.

### Added

- **Four library tools in the notes server**, which only read and need no approval: `find_resources`,
  `search_library`, `read_library` and `compare_library_passage`. They work in the background, name books as people do,
  and give the exact text with citation and link, or say why not. See the
  [guide](docs/notes-guide.md#read-your-books).
- `logos-notes library` shows and changes the limits, and turns reading on for ChatGPT. For ChatGPT it is off at first.
- **Every answer says what it leaves out:** results that were not looked at, parts, pages and verses that are missing,
  footnotes, and lines that are uncertain.
- Searching, and reading by the name of a chapter, need the Screen Recording permission of macOS. The rest works without it.

### Changed

- A change to notes waits up to 30 seconds for a book that is being read. The answer with the number of the request
  still comes within 45 seconds.

### Fixed

- The notes server ends in order when its client is suddenly gone, or asks twice. It finishes the change it is making first.

## 1.4.0 - 2026-12-26

You can keep using your Mac while an AI assistant changes your Logos notes.

### Changed

- **Changes are made in the background.** Logos stays behind the app you work in.
  Your mouse, keyboard and clipboard are not used. This holds for every change:
  creating, renaming and trashing notebooks, creating, replacing, moving and trashing
  notes, and batches.
- While you use Logos yourself, changes wait, and go on when you switch to another
  app.
- The approval window says which way the changes will be made.

### Added

- `logos-notes work foreground` brings back the way of 1.3.0, and
  `logos-notes work background` ends it. Nothing switches by itself: if the
  background fails, the request stops.

### Fixed

- Replacing the text of a note longer than the Logos window was refused.
- A long text no longer runs out of time.
- `logos-notes chatgpt install` could fail while the endpoint was running, and leave it
  stopped.
- A request sent right after a finished one could be refused as `busy`.

### Good to know

- The Logos window must be open on the desktop you are using. It can move to just
  behind the window you work in.
- If you click in Logos while text is being typed, typing stops at once. The note is
  then incomplete and needs your review.
- The background relies on a macOS function that Apple does not document. See
  [how it works](docs/design/2026-12-26-background-execution.md).
- Tools, parameters, settings, approval and journal are unchanged. Restart your
  client, and run `logos-notes chatgpt install` again if you use ChatGPT.

## 1.3.0 - 2026-12-26

You can now let an AI assistant write complete Bible studies in Logos and organize
your notes, with your approval for every change.

### Added

- **Four reading tools** in the study server: `list_notebooks`, `get_notebook`,
  `search_notes` and `get_note`. They return stable IDs and whole texts.
- **A notes server for macOS**, `logos-notes-mcp`. It creates, renames and trashes
  notebooks, and creates, replaces, moves and trashes notes, one at a time or as a
  batch of up to 60. `create_bible_study` makes a notebook with its notes in one
  approval. It is off until you turn it on.
- **An approval window** that shows every change with its full text. There is no
  way to skip it.
- **The `logos-notes` command** to turn changes on or off, choose notebooks and
  kinds of change, and settle unclear results.
- **An endpoint for ChatGPT**, separate from the read-only one, with its own secret
  for each account.

### Fixed

- The study server ended at once when it was started through the command that npm
  installs (`logos-mcp`).
- The README and the desktop extension linked to a repository that no longer exists.

### Changed

- The study server registers 40 tools instead of 36. Existing tools, the
  `remote-read-only` profile and its three tools are unchanged.

### Removed

- The create-only prototype and its `create_reference_note` and
  `get_note_request` tools, which were never released. Its settings file still
  works, and allows only creating notes until you change it.

### Good to know

- Changing notes needs macOS, Logos 56.0.0.0242 (or a version you accept yourself)
  and someone at the Mac.
- Logos's terms restrict automated use. Get their permission first; see
  [the guide](docs/notes-guide.md#permission-from-logos).
- ChatGPT Business was tested live after this version was published, on one Mac:
  see [the results](docs/design/2026-12-26-read-write-release-roadmap.md#chatgpt-business-live-on-2026-12-26).
  Personal ChatGPT accounts were not tested.
- If a request stops because the mouse moved, the next one can stop as well, because
  a menu is still open in Logos. Nothing is changed, and asking once more works.
