#!/usr/bin/env node
// Reads the owner's Logos books, and reads and changes their notes, for an MCP client on this Mac, over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLibrary } from "../library/library.js";
import { ChangeRequests } from "./requests.js";
import { createNotesServer } from "./server.js";
import { writerDir } from "./settings.js";
import { systemDeps, whenClosed } from "./system.js";

if (process.platform !== "darwin") {
  console.error("Changing Logos notes works only on macOS.");
  process.exit(1);
}

const closed = whenClosed(process.stdin, process.stdout);
const dir = writerDir(), library = createLibrary(dir);
const requests = new ChangeRequests(systemDeps(dir), closed);
const server = createNotesServer({ requests, library, remote: false });
closed.addEventListener("abort", () => {
  // A change or a read under way is finished before the program ends.
  void Promise.all([requests.idle(), library.close()]).finally(() => process.exit(0));
});
await server.connect(new StdioServerTransport());
