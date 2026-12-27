# Logos MCP 1.5.0 candidate

The macOS Logos Notes server adds four read-only tools for the owner's books. Use `find_resources` to find owned editions, `search_library` to locate material, `read_library` for a cited passage, page, entry or section, and `compare_library_passage` for one passage across translations or commentaries. Existing note changes still require the owner's approval on the Mac.

Use the [Notes guide](notes-guide.md#read-your-books) for tool limits, permissions and recovery, and the [ChatGPT guide](../logos-mcp-server/docs/chatgpt.md#reading-your-books) when both connections are present. Book text sent to ChatGPT reaches the connected account. The owner must enable this separately on the Mac. The library keeps retrieved text and search snippets in process memory. Logos itself can record searches and opens in its history.

The npm archive contains the notes server and the separate study server. The Claude desktop bundle, if built, contains the study server. Use the npm archive for the new Logos Notes library tools. Use Logos automation only within the permission granted by Logos to the account owner.

Search snippets are approximate. Filters apply to the portion of the search results the reader saw. Follow a verified result to quote from the book. Sections may need several calls, and incomplete or uncertain reads are marked. The background tools depend on macOS and Logos UI behavior. If a read is interrupted, close only tabs or Print/Export windows you recognize before retrying. When a cleanup notice appears, check the window and the previous reading position of any reused tab.

See the [acceptance checklist](acceptance-1.5.0.md) for qualification. The following procedure applies to the Office Mac after installation approval.

## Office Business production

The current Office deployment uses the unified 1.5.0 npm archive documented in the [qualification receipt](qualification-1.5.0.md#office-business-production-handoff). In a fresh Business chat with only Logos Notes enabled, run passage context, a personal study search and a cited KJV book read. Verify the three tool calls, citation and edition. Keep Logos behind another app during the read and leave the returned Logos link unclicked. Report any foreground change or window-restoration warning. The separate read-only connector can stay disabled after this check. Do not remove its server until any other consumers have been checked.

For a later approved Office package swap, follow the preflight and endpoint refresh below. Retain the current unified package as the rollback for a subsequent candidate. For recovery to the pre-unification 1.5.0 package, use its separately qualified archive. Recovery to 1.4.0 uses the steps below. Preserve the existing journal, settings and credentials.

## Install after approval

1. Use Node 24, 25 or 26 and the existing npm prefix `/opt/homebrew`. Verify the SHA-256 of both the approved `logos-mcp-server-1.5.0.tgz` and the preserved `logos-mcp-server-1.4.0.tgz` against the qualification receipt. Confirm the installed version is 1.4.0. Pause new client requests and wait for active reads to finish. Call `get_change_request` with `waitSeconds: 0` on the existing Notes connection to check the latest request and use `logos-notes status` to check for unresolved work. Finish or resolve any outstanding request before proceeding.
2. Leave the existing settings, request journal, endpoint and tunnel configuration in place. End old Claude sessions that use `logos-notes-mcp`. Use the absolute path to the verified package in this command.

   ```sh
   npm install --global --prefix /opt/homebrew /absolute/path/logos-mcp-server-1.5.0.tgz
   logos-notes chatgpt install
   logos-notes status
   ```

3. If prompted, have the owner confirm Accessibility for `Logos Notes`. Screen Recording is needed for search and heading lookup. For ChatGPT, obtain separate approval before enabling book reads with `logos-notes library chatgpt on`. Keep the older read-only connector and the existing tunnel and credentials in place.
4. Open fresh Claude and ChatGPT Business sessions. Check the Notes server advertises 1.5.0 and the four library tools alongside its 16 existing tools. Verify `list_notebooks` and a read-only owned-book query in Claude. With owner opt-in, verify a named edition and cited result in Business with both connectors enabled. Leave note mutations out of the installation smoke test unless separately approved.

## Roll back to 1.4.0

Pause new requests, finish active reads and changes, and use `get_change_request` and `logos-notes status` as in the upgrade preflight. Close the candidate client sessions, verify the rollback archive and run:

```sh
npm install --global --prefix /opt/homebrew /absolute/path/logos-mcp-server-1.4.0.tgz
logos-notes chatgpt install
logos-notes status
```

Start fresh client sessions. Confirm version 1.4.0, its 16 Notes tools, the pre-upgrade journal state, and the existing Business connection. Keep the 1.5.0 library-specific files for a possible retry. They are separate from the 1.4.0 settings and journal. If the upgrade left a tab or Print/Export window open, the owner can inspect and close it in Logos.
