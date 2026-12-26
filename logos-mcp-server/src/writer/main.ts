#!/usr/bin/env node
// Reads and changes Logos notes for an MCP client on this Mac, over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ChangeRequests } from "./requests.js";
import { createNotesServer } from "./server.js";
import { writerDir } from "./settings.js";
import { systemDeps, whenClosed } from "./system.js";

if (process.platform !== "darwin") {
  console.error("Changing Logos notes works only on macOS.");
  process.exit(1);
}

const closed = whenClosed(process.stdin);
const requests = new ChangeRequests(systemDeps(writerDir()), closed);
const server = createNotesServer({ requests, remote: false });
closed.addEventListener("abort", () => {
  // A change under way is finished and checked before the program ends.
  void requests.idle().finally(() => process.exit(0));
});
await server.connect(new StdioServerTransport());
