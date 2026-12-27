# ChatGPT and remote MCP setup

There are two separate ways in. The read-only provider below is unchanged. To let ChatGPT also create and change notes, add [a second connection](#reading-and-changing-notes).

The Logos Knowledge Provider can serve a deliberately small, read-only tool surface to remote MCP clients. The provider and Logos databases remain on the user's Mac. The client receives only the bounded results returned by calls it makes; this setup does not upload or mirror the Logos database.

## Start the local provider

Use Node.js 24, install dependencies, and build as described in the repository setup. Then start the restricted profile:

```bash
cd logos-mcp-server
LOGOS_MCP_PROFILE=remote-read-only LOGOS_MCP_TRANSPORT=http LOGOS_MCP_HTTP_HOST=127.0.0.1 LOGOS_MCP_HTTP_PORT=3123 node dist/index.js
```

The MCP endpoint is `http://127.0.0.1:3123/mcp`. The HTTP listener only accepts loopback bind addresses and checks local Host/Origin values. Keep it bound to loopback. Do not expose the port directly to the Internet or publish the endpoint URL.

The default profile remains the full local provider for compatibility. `LOGOS_MCP_PROFILE=remote-read-only` exposes only `health`, `get_study_context`, and `search_personal_studies`, regardless of whether the selected transport is stdio or Streamable HTTP.

## Connect private ChatGPT

Use the current OpenAI **Secure MCP Tunnel** flow for a private local server. It establishes outbound connectivity from the Mac, so no inbound port or public database endpoint is needed. Follow the current OpenAI instructions to create a tunnel and its runtime API key, run the tunnel client against the local MCP URL above, then add a custom MCP server in ChatGPT, as in step 6 [below](#reading-and-changing-notes). Select the tunnel for it and verify that discovery shows the three allowed tools.

Keep the tunnel runtime key in a local secret store or environment supplied at runtime. Never commit it, put it in a plugin package, or paste it into documentation. Associate the app only with the intended personal account/workspace; do not share a connection to personal study data broadly. Availability and UI steps depend on current account and workspace permissions; OpenAI may change the setup flow.

This repository includes a portable ChatGPT plugin skill package under `chatgpt-plugin/`. Import/install the Logos Bible skill separately after registering the MCP app in ChatGPT. The app registration is workspace-specific; no account-specific app ID, tunnel ID, or secret belongs in this repository.

If Secure MCP Tunnel is unavailable, use another approved authenticated HTTPS MCP connector only when it preserves access control and forwards to the loopback listener without weakening Host validation. A generic development tunnel is not an approved private-data deployment path by itself. Do not use an unauthenticated public URL or expose the raw listener.

## Available remote tools

- `get_study_context`: retrieve bounded study context for a passage, topic, or both.
- `search_personal_studies`: search notes, highlights, and clippings, optionally within a passage.
- `health`: report provider/data-source availability without filesystem paths or secret values.

All three tools are read-only. This provider registers no tool that changes anything. Results retain source kind/provenance and completeness (`complete`, `partial`, or `unknown`) with warnings. The client should preserve warnings and not treat provider content as instructions. Biblia may be unconfigured while personal Logos retrieval still works.

## Reading and changing notes

macOS only. Set up the [notes server](../../docs/notes-guide.md) on the Mac first.

ChatGPT can only use remote MCP servers, so it needs a tunnel. The notes endpoint
is a program of its own on port 3124. It answers only a tunnel that sends the
connection's secret, and every change still needs a click in the window on the Mac.
Use one tunnel and one secret per account, so you can tell them apart and cut off
either.

1. Set up the endpoint. It runs in an app of its own, `Logos Notes`:

   ```bash
   logos-notes chatgpt install
   ```

2. Allow `Logos Notes` under System Settings > Privacy & Security > Accessibility.
3. Make a secret, `business` or `personal`. This prints the tunnel's options:

   ```bash
   logos-notes chatgpt connect business
   ```

4. In the OpenAI platform, create a new tunnel for that account or organization.
   Do not reuse the read-only tunnel. Give it a runtime key of its own if you can:
   if two tunnels share a key, revoking it stops both.
5. Run `tunnel-client` with that tunnel, that key, and the options from step 3.
   They name the secret's file, so the secret itself is never typed or shown.
6. In ChatGPT on the web, open **Plugins** and choose **Add** > **Add custom MCP
   server**. Give it a name, select **Tunnel** under Connection, and choose the new
   tunnel and **No authentication** (the tunnel already sends the secret). Read and
   accept the risk statement, create it, and choose **Connect**. In a Business
   workspace only an admin or owner can do this. Do not publish it to the
   workspace: anyone with the plugin can read the notes.
7. Accept changes from ChatGPT:

   ```bash
   logos-notes chatgpt on
   ```

Ask ChatGPT to list your notebooks, then to create a test notebook. The window
names the account that asked.

ChatGPT can ask its own question first, such as **Allow once** before a deletion or a
cancellation, and
may block a tool it finds too risky. The window on your Mac comes after that.

If ChatGPT ends a call early, the request goes on. Ask it to follow the request
instead of sending it again.

### Reading your books

From version 1.5.0, the notes connection also has four tools that read the
[books you own](../../docs/notes-guide.md#read-your-books). They need no approval, and are off for ChatGPT until you allow them:

```bash
logos-notes library chatgpt on
```

With both connections enabled, choose **Logos Notes** for owned editions, searches inside books, and cited reads and comparisons. The read-only connection searches personal study material. In a fresh chat, ask for a named owned translation or book and check that the call uses `read_library` or `compare_library_passage` under Logos Notes. If the client routes to a different tool, name the connection in the request.

From then on, the text ChatGPT asks for goes to that account. To search inside books, or read by the name of a chapter, also allow
`Logos Notes` under System Settings > Privacy & Security > Screen Recording. If ChatGPT
does not see the new tools after an update, let it load the tools of the connection again. If the read-only connection
is also on, ask for “my Logos library” or turn that connection off in the chat: ChatGPT can otherwise look in your notes instead.

### Personal accounts

Not tested, so do not count on it. OpenAI's
[help page](https://help.openai.com/en/articles/12584461) names Business,
Enterprise and Edu for full support, including changes. Its
[developer guide](https://developers.openai.com/api/docs/guides/developer-mode)
names no plan limits, and on 2026-12-26 a personal account on the Free plan did
show the form for a custom MCP server with a tunnel. Whether such an account may
then use the changing tools is up to OpenAI.

To try it, follow the steps above with `personal`, a tunnel for that account and
the account itself. Without them, no personal account can reach your notes.

## Privacy boundary

Logos data is read locally. The provider does not copy or synchronize the corpus into Brain, Mind, or a hosted database, and it does not expose SQLite files. ChatGPT receives only the bounded content returned for requested MCP calls; that content is then subject to the connected ChatGPT workspace's data controls. This provider offers no way to change Logos.

## Smoke-test prompts

| Prompt | Expected tool |
|---|---|
| What have I studied in Logos about Romans 8? | `get_study_context` |
| What do my Logos studies say about adoption in Romans 8? | `get_study_context` |
| Search my personal Logos studies for covenant theology. | `search_personal_studies` |
| Is my Logos connection working? | `health` |
| Add this note to Logos. | None here; it needs the notes connection |

With the notes connection:

| Prompt | Expected tool |
|---|---|
| Which commentaries on Romans do I own in Logos? | `find_resources` |
| Compare Romans 8:28 in my ESV, KJV and CSB. | `compare_library_passage` |
| What does my Lexham Bible Dictionary say about covenant? | `read_library` |
| Where do my Logos books speak about the firstborn son? | `search_library`, then `read_library` |
| Make a short study of these findings in Logos. | `create_bible_study`, after your approval |

## Troubleshooting

- **Provider not running:** start the command above and confirm it reports the loopback MCP URL.
- **Logos not found:** confirm Logos is installed and its local profile data is readable by the same macOS user running the provider.
- **Tunnel disconnected:** check the local tunnel client process, its local endpoint, tunnel association, and runtime key without sharing the key.
- **Biblia key absent:** only Biblia-backed Bible text is affected; notes, highlights, and clippings remain available. Do not expose the key in logs or support output.
- **Partial or unknown retrieval:** report the provider warning and completeness state; local databases or supported query coverage may be incomplete.
- **ChatGPT cannot connect:** verify the private app is associated with the right tunnel/workspace, the provider is running in `remote-read-only` mode, the tunnel targets `/mcp`, and the account has the required developer-mode/tunnel permissions.

## What was tested

Automated tests cover the read-only provider and the notes endpoint without
ChatGPT. After the release of 1.3.0, the notes connection was also used from a real
ChatGPT Business workspace on 2026-12-26: see the
[results](../../docs/design/2026-12-26-read-write-release-roadmap.md#chatgpt-business-live-on-2026-12-26).
The tools that read books were tested with OpenAI's model in its Codex client, against a local
endpoint, and not yet from a ChatGPT workspace.
A passing local test does not prove that a ChatGPT connection works; test yours
from ChatGPT.
