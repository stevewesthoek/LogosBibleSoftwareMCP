#!/usr/bin/env node
// Starts the create-only note writer over stdio. It has no network transport
// and ignores the study server's transport settings.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { askOwner } from "./approval.js";
import { createWriterServer } from "./server.js";
import { loadSettings, writerDir } from "./settings.js";
import { systemDeps, whenClosed } from "./system.js";
import { createUiHelper } from "./ui-helper.js";

if (process.platform !== "darwin") {
  console.error("The Logos note writer runs only on macOS.");
  process.exit(1);
}

const dir = writerDir();
const server = createWriterServer({
  ...systemDeps(dir),
  ui: createUiHelper(),
  settings: () => loadSettings(dir),
  approve: (request, signal) => askOwner(request, undefined, signal),
  signal: whenClosed(process.stdin),
});
await server.connect(new StdioServerTransport());
