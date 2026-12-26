# Reading and changing your Logos notes

From version 1.3.0, an AI assistant can work with your Logos notebooks and notes:
find and read them, write complete Bible studies, and rename, move, replace or
delete things when you ask. You approve every change in a window on your Mac.

| | Study server (`logos-mcp`) | Notes server (`logos-notes-mcp`) |
|---|---|---|
| Can do | Everything the study tools do, and read notebooks and notes | Read **and change** notebooks and notes |
| Changes anything? | No | Only what you approve |
| Works on | macOS and Windows | macOS |

They are separate programs, so clients that use the study server are not affected.

## Install

You need Logos 56 for Mac, Node.js 24 or 26, Xcode's command line tools
(`xcode-select --install`), and one existing notebook in Logos.

1. Install the package from the [release](https://github.com/stevewesthoek/LogosBibleSoftwareMCP/releases/tag/v1.3.0):

   ```bash
   npm install --global https://github.com/stevewesthoek/LogosBibleSoftwareMCP/releases/download/v1.3.0/logos-mcp-server-1.3.0.tgz
   ```

   npm may say that it skipped an install script. That is fine: the tools then use
   the database reader built into Node. To build the package yourself, run
   `npm ci && npm run build && npm pack` in `logos-mcp-server` and install the file
   that makes.

2. With Logos open, accept its version, choose what is allowed, and turn it on:

   ```bash
   logos-notes logos-version
   ```

   ```bash
   logos-notes notebooks all
   ```

   ```bash
   logos-notes changes create update move rename delete
   ```

   ```bash
   logos-notes on
   ```

   To allow single notebooks instead, use `logos-notes notebooks add "TITLE"`.
   Notebooks an assistant created through this tool are always allowed.

3. Connect a client, as below.

## Connect a client

### Claude Code

```bash
claude mcp add --scope user logos-notes -- "$(command -v node)" "$(npm root -g)/logos-mcp-server/dist/writer/main.js"
```

Allow the app you run Claude Code in (Claude, Terminal or your editor) under
System Settings > Privacy & Security > Accessibility. Then start a new session.

### ChatGPT, personal and Business

ChatGPT reaches your Mac through OpenAI's Secure MCP Tunnel, with a connection
of its own for each account. See [ChatGPT setup](../logos-mcp-server/docs/chatgpt.md#reading-and-changing-notes).
Your existing read-only connection stays as it is.

### Which client can do what

| Client | Read | Change | Note |
|---|---|---|---|
| Claude Code | Yes | Yes | Runs on this Mac |
| Claude desktop extension | Yes | No | Contains the study server only |
| ChatGPT, personal | Yes | Over its own tunnel, if your plan allows it | [Check your plan](../logos-mcp-server/docs/chatgpt.md#reading-and-changing-notes). Not yet tested live |
| ChatGPT, Business | Yes | Yes, over its own tunnel | An admin or owner must add it. Not yet tested live |

Whichever client asks, someone has to click in the window on your Mac. A remote
client can never approve its own request.

## Make changes

Ask in ordinary words. For example:

- “Create a Bible study on spiritual gifts in a new notebook, with a note on
  1 Corinthians 12:4-11, one on Romans 12:6-8 and an overview with questions.”
- “Read my notebook ‘Romans’ and add a note with application questions for each
  chapter that has none.”
- “Move my notes about prayer to the notebook ‘Prayer’.”
- “Delete the notebook ‘Old drafts’.”

Then:

1. A window shows every change, with the full text of each note and the passage it
   is attached to. For a deletion it lists what goes with it.
2. Click the button to approve, or **Cancel**. Return also means Cancel. The
   window closes by itself after 15 minutes, and that counts as no.
3. Logos comes to the front. **Leave the mouse and keyboard alone** until your own
   app returns. A note takes 15 to 25 seconds, anything else about 8.

Each change is checked in Logos's database before the next one starts.

### What a note can contain

Plain text of up to 20,000 characters, with paragraphs, quotes, any language and
emoji. Logos turns Bible references into links by itself. A note can be attached
to a verse, a passage (`Romans 12:6-8`) or a chapter, or to nothing.

Your text is never altered. What Logos would change, or you could not see in the
window, is refused with the reason: tabs, two spaces in a row, special spaces,
spaces at the start or end of a line, and hidden characters. So is a passage that
does not exist, such as Romans 17. Bold, lists and other formatting cannot be written yet. Replacing the
text of a formatted note removes its formatting; the window warns you.

### Several changes at once

One request can hold up to 60 changes and needs one approval. Deletions need a
request of their own.

If a request stops halfway, the finished changes stay. Sending exactly the same
request again continues after them, and the window says so. If the assistant words
it differently, it has to add to the notebook that now exists (`addToExisting`).
Either way, a note with the same text and passage in the same notebook is not made
twice.

## Tools

| Tool | What it does | Main parameters |
|---|---|---|
| `list_notebooks` | Lists notebooks with their IDs and counts | `includeTrash` |
| `get_notebook` | One notebook and its notes | `notebook` (ID or exact title) |
| `search_notes` | Finds notes by words, notebook or passage | `query`, `notebook`, `passage` |
| `get_note` | One note in full | `noteId` |
| `create_bible_study` | A notebook and its notes, in one approval | `notebook`, `notes` (`text`, `anchor`), `addToExisting` |
| `create_notebook`, `rename_notebook`, `delete_notebook` | One notebook | `title`, `notebook` |
| `create_note`, `update_note`, `move_note`, `delete_note` | One note | `notebook`, `noteId`, `text`, `anchor` |
| `apply_note_changes` | Several changes in order | `operations` |
| `preview_note_changes` | Names what changes would affect, without asking | `operations` |
| `get_change_request` | Progress and results | `requestId`, `waitSeconds` |
| `cancel_change_request` | Stops before the next change | `requestId` |

The first four are also in the study server. If two
notebooks have the same title, use the ID to read them. To change anything in
them, first rename one in Logos.

## When something goes wrong

| State | Meaning | What to do |
|---|---|---|
| `refused` | Nothing was changed | Follow the reason |
| `stopped` | Some changes were made, the rest were not started | Have the same request sent again |
| `needs_review` | One change is unclear. New requests are blocked | See below |

To settle an unclear change:

1. See what differs in Logos. This changes nothing:

   ```bash
   logos-notes review
   ```

2. Correct it in Logos yourself if needed.
3. Confirm in the window that opens:

   ```bash
   logos-notes review confirm
   ```

| Reason | Fix |
|---|---|
| `version_not_checked` | See [After a Logos update](#after-a-logos-update) |
| `no_accessibility` | Allow the app under Accessibility, then restart it |
| `not_done` | Close extra Notes panels in Logos, leave the Mac alone, and try again |
| `sync_pending` | Logos is still receiving notes. Wait a minute |
| `changed_since_approval` | Something was edited while the window was open. Ask again |
| `paused` | Three requests from ChatGPT in a row were refused, cancelled or not answered. It must wait 15 minutes |

A notebook whose creation ended as unclear is not on the list of notebooks this
tool made. If you keep it and allow single notebooks only, add it with
`logos-notes notebooks add`.

**Undo a deletion:** open **Trash** at the bottom of the Notes panel in Logos and
restore the item. This tool never deletes permanently. A replaced text is not
kept anywhere, so copy it first if you may want it back.

### After a Logos update

An update can move the buttons this tool uses, so it stops until you accept the
new version:

1. Open Logos and accept its version:

   ```bash
   logos-notes logos-version
   ```

2. Ask for a throwaway notebook with one short note on a verse. Check it in Logos,
   then ask to delete the notebook.
3. If anything is refused or unclear, turn the tool off with `logos-notes off` and
   wait for a new version of it.

## Turn it off

At once, for every client:

```bash
logos-notes off
```

A running request finishes the change it is making, checks it, and stops. For ChatGPT only, use
`logos-notes chatgpt off`, or `logos-notes chatgpt disconnect personal` (or
`business`) to refuse reading too.

To go back to reading only:

```bash
claude mcp remove --scope user logos-notes
```

```bash
logos-notes chatgpt remove
```

To remove the programs as well:

```bash
npm uninstall --global logos-mcp-server
```

Notes made with 1.3.0 are ordinary Logos notes and stay. Keep the folder with your
settings and journal if you may install it again: the journal is how a repeated
request knows what it already did.

## Upgrade

Install the newer package in the same way, and start a new session in your client.
If you use ChatGPT, run `logos-notes chatgpt install` again. Your settings and
secrets stay. macOS may ask you to allow `Logos Notes` under Accessibility again.

If you used the create-only prototype, remove its registration
(`claude mcp remove logos-note-writer`). Its settings keep working, and allow only
creating notes until you run `logos-notes changes`.

## Limits

- macOS only, with one Logos account and one Logos window.
- Someone must be at the Mac, and cannot use it while changes are made.
- The tool uses Logos's own buttons. An update to Logos can move them. It then
  stops rather than guesses, and only runs on versions you accepted.
- Highlights and clippings can be read but not changed. Notes outside a notebook
  cannot be changed.
- “Finished” means saved on this Mac. Syncing to your other devices is up to Logos.
- It can run at the same time as the study tools, but not while another program
  is clicking in Logos.

## Security

- Nothing is written to Logos's databases. They are only read.
- There is no setting, tool or parameter that skips the approval window.
- The settings are in `~/Library/Application Support/logos-note-writer`, readable
  by you alone. The journal there holds titles, IDs and results, but no note text.
- An assistant that may run commands as you could still change these settings or
  operate your screen. Use a mode that asks before commands when that matters.
- The endpoint for ChatGPT listens on this Mac only and answers nobody without the
  connection's secret. Accessibility is given to its own small app, not to the
  tunnel. That app runs Node code from the installed package, so whoever can
  change those files as you gets the same access.

## Permission from Logos

Logos's terms restrict automated use. The owner of this installation has stated
that they have an individual exemption, and that it covers automating the app and
sending note text to an AI service. The document has not been seen by the authors
of this software.

The exemption is personal. **It does not pass to other users of this software.**
Get your own permission before you use the notes server. Still open for this
owner: whether the exemption has an end date, and whether it covers other people
in a ChatGPT Business workspace. Until that is known, give the Business connection
to the owner's own account only.
