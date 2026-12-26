import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LookupError, NotebookReader } from "../services/notebooks.js";

const reply = (value: object, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value as Record<string, unknown>,
  isError,
});

/** Turns a failed lookup into an answer the client can act on. */
function answer(query: () => object) {
  try {
    return reply(query());
  } catch (error) {
    if (error instanceof LookupError) {
      return reply({
        error: error.code, message: error.message,
        ...(error.candidates.length ? { candidates: error.candidates.map(({ notebookId, title, notes }) => ({ notebookId, title, notes })) } : {}),
      }, true);
    }
    return reply({ error: "unavailable", message: error instanceof Error ? error.message : "The notes could not be read." }, true);
  }
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const notebook = z.string().min(1).max(300).describe("A notebookId, or the notebook's exact title");
const page = {
  limit: z.number().int().min(1).max(200).optional().describe("Most notes to return (default 25)"),
  offset: z.number().int().min(0).optional().describe("Notes to skip. Use nextOffset from the previous page"),
};

/** Read-only notebook and note tools, shared by every server that offers them. */
export function registerNotebookTools(server: McpServer, reader = new NotebookReader()): void {
  server.registerTool("list_notebooks", {
    title: "List notebooks",
    description: "Lists the user's Logos notebooks with their IDs, titles and number of notes. Titles can repeat; the ID names one notebook.",
    inputSchema: { includeTrash: z.boolean().optional().describe("Also list notebooks in the Logos trash") },
    annotations: READ_ONLY,
  }, async ({ includeTrash }) => answer(() => ({ notebooks: reader.notebooks(includeTrash) })));

  server.registerTool("get_notebook", {
    title: "Read a notebook",
    description: "Returns one notebook and a page of its notes, with a short excerpt of each. Use get_note for a note's whole text.",
    inputSchema: { notebook, ...page },
    annotations: READ_ONLY,
  }, async ({ notebook, limit, offset }) => answer(() => ({ notebook: reader.notebook(notebook), ...reader.notes({ notebook, limit, offset }) })));

  server.registerTool("search_notes", {
    title: "List or search notes",
    description: "Lists the user's Logos notes, most recently changed first, with IDs and short excerpts. Filters by notebook, by words that must all occur, and by the Bible passage a note is anchored to.",
    inputSchema: {
      query: z.string().max(300).optional().describe("Words that must all occur in the text, notebook title or tags"),
      notebook: notebook.optional(),
      passage: z.string().max(120).optional().describe("Only notes anchored within this passage, such as Romans 8 or John 3:16-18"),
      includeHighlights: z.boolean().optional().describe("Also return highlights, which usually have no text"),
      ...page,
    },
    annotations: READ_ONLY,
  }, async ({ includeHighlights, ...options }) => answer(() => reader.notes({ ...options, highlights: includeHighlights })));

  server.registerTool("get_note", {
    title: "Read a note",
    description: "Returns one note's whole text, notebook, anchors and tags. Formatting such as bold or lists is named but not shown.",
    inputSchema: { noteId: z.string().min(1).max(100).describe("The note's ID, from search_notes or get_notebook") },
    annotations: READ_ONLY,
  }, async ({ noteId }) => answer(() => reader.note(noteId)));
}
