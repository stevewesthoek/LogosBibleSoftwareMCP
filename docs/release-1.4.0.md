# Logos MCP 1.4.0

You can keep using your Mac while an AI assistant changes your Logos notes.

- **In the background:** every change is made in the Logos window behind the app you
  work in. Your mouse, keyboard and clipboard are not used.
- **Out of your way:** while you use Logos yourself, changes wait.
- **Never by surprise:** you still approve every change. If something cannot be done
  in the background, it stops. The old way is there only if you choose it.

## Files

- `logos-mcp-server-1.4.0.tgz`: both servers, for Claude Code and ChatGPT. See
  [Reading and changing your Logos notes](https://github.com/stevewesthoek/LogosBibleSoftwareMCP/blob/main/docs/notes-guide.md).
- `logos-bible-1.4.0.mcpb`: the Claude desktop extension. It reads, and does not
  change notes.

## Upgrade

Install the package, then start a new session in your client. If you use ChatGPT, run
`logos-notes chatgpt install` again; macOS may ask for Accessibility again. Your
settings stay.

To go back, run `logos-notes work background` if you had chosen the foreground, and
install 1.3.0.

## Before you use it

- **Logos's terms restrict automated use. Get their permission first.** The author's
  own exemption does not cover you.
- The Logos window must be open on the desktop you are using. It stays behind the
  window you work in, but can cover others.
- Clicking in Logos while a text is being typed stops it halfway, and you then have to
  review that note.
- The background relies on a macOS function that Apple does not document. An update of
  macOS or Logos can end it.
- Personal ChatGPT accounts were not tested.

[All changes](https://github.com/stevewesthoek/LogosBibleSoftwareMCP/blob/main/CHANGELOG.md)
