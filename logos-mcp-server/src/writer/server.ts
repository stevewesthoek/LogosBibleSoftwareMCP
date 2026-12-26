import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createReferenceNote, MAX_BODY, TEXT_EXCLUSIONS, TEXT_RULE, type WriterDeps } from "./create-note.js";
import { Journal } from "./journal.js";
import { Stop } from "./types.js";

const reply = (value: object, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value as Record<string, unknown>,
  isError,
});

/** The local, create-only server. It shares no tools with the study server. */
export function createWriterServer(deps: WriterDeps): McpServer {
  const server = new McpServer(
    { name: "logos-note-writer", version: "0.1.0" },
    {
      instructions:
        "Creates one Logos note at a time, each approved by the owner in a dialog on this Mac. Never repeat a request that returned needs_review or timed out: look it up with get_note_request and tell the owner.",
    },
  );
  server.registerTool(
    "create_reference_note",
    {
      title: "Create a note on a verse",
      description:
        "Creates one plain-text Logos note anchored to one Bible verse, in one approved notebook. The owner must approve it on this Mac. It can wait up to two minutes for Logos to finish syncing before the dialog, and uses Logos afterwards for about 20 seconds, at most three minutes. Cancelling works only until New note is pressed. Returns created, refused (nothing was created) or needs_review (a note may exist; do not repeat the request).",
      inputSchema: {
        notebook: z.string().min(1).max(200).describe("Exact title of an existing notebook the owner has allowed"),
        reference: z.string().min(1).max(60).describe("One verse, such as Romans 8:28"),
        body: z.string().min(1).max(MAX_BODY).describe(`One paragraph. It must ${TEXT_RULE}. ${TEXT_EXCLUSIONS}. The verse itself belongs in reference`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (request, { signal }) => {
      const result = await createReferenceNote(request, { ...deps, signal: AbortSignal.any(deps.signal ? [signal, deps.signal] : [signal]) });
      return reply(result, result.result !== "created");
    },
  );
  server.registerTool(
    "get_note_request",
    {
      title: "Look up a note request",
      description: "Returns the recorded state of one note request, or of the latest one. Read-only.",
      inputSchema: { requestId: z.uuid().optional().describe("Omit for the latest request") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ requestId }) => {
      try {
        const records = new Journal(deps.dir).records();
        const found = requestId ? records.find((r) => r.requestId === requestId) : records.at(-1);
        if (!found) return reply({ found: false });
        const { bodyHash: _hash, ...shown } = found;
        return reply({ found: true, ...shown });
      } catch (error) {
        return reply({ found: false, code: error instanceof Stop ? error.code : "internal_error" }, true);
      }
    },
  );
  return server;
}
