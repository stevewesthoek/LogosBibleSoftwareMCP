# Using the Logos note writer

A local tool that lets Claude Code create one Logos note at a time, on one Bible
verse, after you approve each note in a dialog on your Mac. It cannot edit, move
or delete notes. How it works and why:
[design](design/2026-12-26-create-only-note-tool-design.md).

**Status: turned on by the owner on 2026-12-26**, for Claude Code in one worktree
and for the notebook `MCP Gate B 2026-12-26`. The owner accepted the release and
confirmed that their Logos exemption covers automating the app and sending note
text to an AI service. The [acceptance note](#acceptance-note) passed the same
day.

## Which clients can use it

Only a client you register it with, on this Mac. The steps register it with
Claude Code for this one worktree. It is a separate server from the read-only Logos
MCP, has no network access, and is not part of the npm package or the Claude
desktop extension.

ChatGPT cannot use it. The personal and Business connections both reach the
read-only provider, which offers three read-only tools and runs from a separate
copy without the writer. Do not add the writer to a remote connector.

## Turn it on

You need macOS, Xcode's command line tools, and Accessibility access for the app
that runs Claude Code. Run everything from `logos-mcp-server`.

1. Build it:

   ```bash
   npm run build
   ```

2. Write the settings. `notebooks` holds the exact titles of existing notebooks
   it may use; `logosVersions` the Logos versions it was checked with.

   ```bash
   (umask 077; mkdir -p "$HOME/Library/Application Support/logos-note-writer"; echo '{"enabled": true, "notebooks": ["MCP Gate B 2026-12-26"], "logosVersions": ["56.0.0.0242"]}' > "$HOME/Library/Application Support/logos-note-writer/settings.json")
   ```

3. Register it with Claude Code for this worktree. This writes `.mcp.json` in the
   repository's top folder, which Git ignores:

   ```bash
   (N="$(command -v node)"; W="$PWD/dist/writer/main.js"; cd .. && claude mcp add --scope project logos-note-writer -- "$N" "$W")
   ```

   Do not use `--scope local`. In a Git worktree it covers the main checkout and
   every other worktree too.
4. Start a new Claude Code session in this folder, and approve
   `logos-note-writer` if it asks. The session then offers
   `create_reference_note` and `get_note_request`.

   In bypass permissions mode it does not ask, for the server or for each call,
   and `claude mcp get` may still say "Pending approval". The dialog on the Mac
   is then the only approval. The mode cannot turn it off: the writer shows it
   itself and has no setting to skip it. But that mode also lets Claude run any
   command as you, which could change the writer's settings or operate the
   screen. A session that asks before running commands is safer for writing notes.

`npm run build` and removing `dist` affect the running tool, because it runs from
`dist/writer`. After a change to the code, build again.

To allow another notebook, add its exact title to `notebooks`. The change applies
to the next request. Two active notebooks with the same title are refused.

## Approve a note

1. Ask Claude for a note, naming the notebook and the verse. For example: Create
   a note on Romans 8:28 in MCP Gate B 2026-12-26: “God’s love holds.”
2. The tool waits until Logos has been quiet for 90 seconds, for at most two
   minutes. Then a dialog shows the notebook, the verse and the exact text.
3. Click **Create note** within 60 seconds. Cancel, Return or no answer means no
   note.
4. Leave the mouse and keyboard alone while Logos is in front, usually about 20
   seconds. Close extra Notes panels in Logos first; it works with only one.

| Answer | Meaning |
|---|---|
| `created` | The note is saved and matches exactly. Syncing is not confirmed. |
| `refused` | No note was made. The reason says what to change. |
| `needs_review` | A note may exist, perhaps blank or incomplete. New notes are blocked. |

## What a note can contain

- One verse, such as `Romans 8:28` or `Rom 8:28`. No ranges or whole chapters.
- One paragraph of up to 500 characters, starting with a letter or an opening
  quote.
- Letters, including accented Latin ones such as é and ā, digits, single spaces,
  and hyphens inside words.
- `. , : ! ?` at the end of a word, curly quotes “ ” ‘ and the curly apostrophe ’.

Refused before the dialog, and never changed for you:

- Straight quotes and apostrophes, which Logos rewrites: `God's` is refused and
  `God’s` is accepted. If you type a straight one, Claude is told to send the
  curly one, and you see it in the dialog.
- Bible references inside the text, such as `John 3:16` or `Romans 8`, which
  Logos turns into links. The note's own verse is its anchor.
- Everything else, including dashes, brackets, semicolons, Greek and Hebrew.

## Turn it off at once

```bash
rm "$HOME/Library/Application Support/logos-note-writer/settings.json"
```

This refuses every new request, and any request that has not yet pressed New
note. To stop one that is already typing, click another app. That leaves an
incomplete note and a request to review.

## Settle an unclear result

1. Do not repeat the request. See what changed; this alters nothing:

   ```bash
   node dist/writer/review.js
   ```

2. In Logos, keep, finish or delete the note yourself.
3. Open the review dialog and click **Mark as reviewed**:

   ```bash
   node dist/writer/review.js confirm
   ```

If it reports a damaged journal, nothing can be created. Keep the file, and have
it looked at rather than deleting it: it may hold an unresolved request.

## Limits

- Someone must be at the Mac for every note.
- It works with one Logos account, one Logos window and the listed Logos
  versions. Every Logos update needs a new check before its version is added.
- Do not use it at the same time as the Logos MCP's tools that open or control
  Logos, or an agent that can click on this screen.
- A duplicate is the same text on the same verse in the same notebook. It stays
  refused even if you delete the note.
- An MCP client that gives up after less than about six minutes may cancel a
  slow request. Before the press that means no note. Afterwards the note is still
  finished; `get_note_request` shows the result.

## Acceptance note

**Passed on 2026-12-26.** One note in the test notebook, with curly quotes, `?`,
accented letters and a length near the limit. Then the same request again, which
was refused as a duplicate without a dialog. For a new Logos version, repeat it
with a new number, such as `LMCP-ACC-02`.

> LMCP-ACC-01 Acceptance note, safe to delete. “Why does this matter?” asked José. It’s a fair question, and the disciples’ answer was simple: love one another. ‘Follow me,’ he said, and they followed. The word agápē names a self-giving love, not a passing mood. Does it cost something? Yes! It asks for time, patience and a well-kept promise. A naïve reader may miss that, but a careful one will not. This last sentence only makes the note long enough to test the limit.

If it does not pass, leave the writer off and settle the result as above.

## Roll back

```bash
(cd .. && claude mcp remove --scope project logos-note-writer)
```

Then turn it off as above, and remove the programs:

```bash
rm -rf dist/writer "$HOME/Library/Caches/logos-note-writer"
```

Keep `journal.jsonl`; it prevents duplicates and records unresolved requests.
Notes already created stay in Logos. The read-only Logos MCP is not affected at
any point.
