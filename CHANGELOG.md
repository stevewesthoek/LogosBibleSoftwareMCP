# Changelog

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
