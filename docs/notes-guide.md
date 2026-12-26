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

1. Install the package from the [release](https://github.com/stevewesthoek/LogosBibleSoftwareMCP/releases/tag/v1.4.0):

   ```bash
   npm install --global https://github.com/stevewesthoek/LogosBibleSoftwareMCP/releases/download/v1.4.0/logos-mcp-server-1.4.0.tgz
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

### ChatGPT Business

ChatGPT reaches your Mac through OpenAI's Secure MCP Tunnel, with a connection
of its own. See [ChatGPT setup](../logos-mcp-server/docs/chatgpt.md#reading-and-changing-notes).
Your existing read-only connection stays as it is.

### Which client can do what

| Client | Read | Change | Note |
|---|---|---|---|
| Claude Code | Yes | Yes | Runs on this Mac |
| Claude desktop extension | Yes | No | Contains the study server only |
| ChatGPT, personal | Not tested | Not tested | [Depends on OpenAI and your plan](../logos-mcp-server/docs/chatgpt.md#personal-accounts) |
| ChatGPT Business | Yes | Yes, over its own tunnel | An admin or owner must add it. Tested live on 2026-12-26 |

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
2. Click the right-hand button to approve (**Make this change**, **Make 5 changes**
   or **Move to trash**), or **Cancel** to its left. Return also means Cancel. The
   window closes by itself after 15 minutes, and that counts as no.
3. Go on with your work in any other app. The changes are made in the Logos window
   behind it. Your mouse, keyboard, clipboard and front app stay yours. A short note
   takes 10 to 20 seconds, anything else about 8, and a long text about 5 seconds
   more for every 1,000 characters.

Each change is checked in Logos's database before the next one starts.

### While changes are made

- **Leave the Logos window open**, on the desktop you are using, and the Mac
  unlocked. It can be behind other windows. If it is hidden or minimized, it comes
  back by itself.
- Logos can move to just behind the window you are working in, and so cover other
  windows that you had in view.
- **If you use Logos, the changes wait.** They go on when you switch to another
  app. After 10 minutes the request stops, and sending it again continues it.
- **Try not to click in Logos while a long text is being typed.** Typing stops at
  once, so nothing ends up in the wrong place. But the note is then half written, and
  you have to [settle it](#when-something-goes-wrong) before anything else can change.
- You may see panels open and close in Logos.

If something cannot be done in the background, the request stops and says why. It
never takes over your screen instead.

### Working in the foreground

Until 1.4.0, Logos came to the front and used your mouse, keyboard and clipboard.
That way is still there, for when the background does not work on your Mac:

```bash
logos-notes work foreground
```

Then take your hand off the mouse and keyboard as soon as you approve, until your
own app returns. If the mouse moves, the tool stops and says so. To go back:

```bash
logos-notes work background
```

Only you can choose this, on your Mac. An assistant cannot. `logos-notes status`
shows which one is on.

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

Parameters in **bold** are required.

| Reading tool | What it does | Parameters |
|---|---|---|
| `list_notebooks` | Lists notebooks with their IDs and counts | `includeTrash` |
| `get_notebook` | One notebook and its notes | **`notebook`**, `limit`, `offset` |
| `search_notes` | Finds notes by words, notebook or passage | `query`, `notebook`, `passage`, `includeHighlights`, `limit`, `offset` |
| `get_note` | One note in full | **`noteId`** |
| `preview_note_changes` | Names what changes would affect, without asking or changing | **`operations`** |
| `get_change_request` | Progress and results, of the latest request unless you name one | `requestId`, `waitSeconds` (up to 45) |

| Changing tool | What it does | Parameters |
|---|---|---|
| `create_bible_study` | A notebook and up to 59 notes, in one approval | **`notebook`**, **`notes`** (each **`text`**, `anchor`), `addToExisting` |
| `create_notebook` | A new notebook. The title must be free | **`title`** |
| `rename_notebook` | A new title. It must be free | **`notebook`**, **`title`** |
| `delete_notebook` | Moves a notebook and its notes to the trash | **`notebook`** |
| `create_note` | A new note | **`notebook`**, **`text`**, `anchor` |
| `update_note` | Replaces a note's whole text | **`noteId`**, **`text`** |
| `move_note` | Moves a note to another notebook | **`noteId`**, **`notebook`** |
| `delete_note` | Moves a note to the trash | **`noteId`** |
| `apply_note_changes` | Up to 60 changes in order, in one approval | **`operations`** |
| `cancel_change_request` | Stops a request before its next change | **`requestId`** |

`notebook` is an ID or the exact title. `anchor` is a verse, passage or chapter,
such as `Romans 8:28`. `limit` is 25 unless you set it, and 200 at most.

Each entry in `operations` names its tool in `change`, with that tool's own
parameters. A later entry can use a notebook that an earlier one creates:

```json
{
  "operations": [
    { "change": "create_notebook", "title": "Romans 8" },
    { "change": "create_note", "notebook": "Romans 8", "anchor": "Romans 8:28", "text": "God works in all things." }
  ]
}
```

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
| `not_done` | Make sure the Logos window is open on the desktop in use, close extra Notes panels, and try again. In the foreground, a menu can still be open in Logos after the mouse moved. The next request then also stops, with "the menu has no New note", and closes it. Ask once more |
| `logos_in_use` | Logos stayed in front. Switch to another app and send the same request again |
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

Notes made with this tool are ordinary Logos notes and stay. Keep the folder with your
settings and journal if you may install it again: the journal is how a repeated
request knows what it already did.

## Upgrade

Install the newer package in the same way, and start a new session in your client.
If you use ChatGPT, run `logos-notes chatgpt install` again. Your settings and
secrets stay. macOS may ask you to allow `Logos Notes` under Accessibility again.

From 1.4.0 changes are made in the background, without any setting. To go back to
1.3.0, first run `logos-notes work background` if you had chosen the foreground:
1.3.0 does not accept a settings file that says so. Then install the 1.3.0 package.

If you used the create-only prototype, remove its registration
(`claude mcp remove logos-note-writer`). Its settings keep working, and allow only
creating notes until you run `logos-notes changes`.

## Limits

- macOS only, with one Logos account and one Logos window.
- Someone must be at the Mac to approve. They can keep using it, except for Logos.
- The Logos window must be open on the desktop in use. Other desktops, full-screen
  apps and a locked Mac were not tested.
- Working in the background relies on a macOS function that Apple does not document.
  A macOS update can end it. The tool then stops and says so, and the foreground
  remains.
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

[Logos's terms](https://www.logos.com/terms) restrict automated use without their
permission. The owner of this installation has declared, on 2026-12-26, that:

- every book and resource in their Logos library was purchased;
- they hold a personal exemption that covers their use of this integration;
- it covers the whole purchased library, and not only notes and notebooks;
- it covers retrieving that content for their own Bible study, theological research
  and book analysis with ChatGPT and Claude.

This replaces the earlier statement here, which covered only automating the app and
sending note text. It is the owner's own declaration. The authors of this software
have not seen the document.

What stays outside it:

- **It does not pass to other users of this software.** Get your own permission first.
- No public redistribution, resale or republication of retrieved text.
- No circumvention of technical protection. Encrypted resource files are not read.
- Conditions of individual publishers still apply. What Logos does not let its own
  owner export is reported as unavailable.
- Use for training AI models, which the terms name separately, is not part of the
  declaration. Keep that setting off in the AI services you connect.
- Still open: whether the exemption has an end date, and whether it covers other people
  in a ChatGPT Business workspace. Until that is known, give the Business connection
  to the owner's own account only.
