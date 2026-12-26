#!/usr/bin/env node
// Rehearses one note in the live Logos app without creating it.
//
//   node dist/writer/rehearse.js <label> <notebook> <verse> <text>
//
// The owner approves each run in a dialog marked REHEARSAL. The MCP server
// does not offer this. Exits 0 only when the boundary was reached.
import { askOwner, rehearsalDialog } from "./approval.js";
import { rehearseReferenceNote } from "./rehearsal.js";
import { loadSettings, writerDir } from "./settings.js";
import { systemDeps } from "./system.js";
import { createRehearsalHelper } from "./ui-helper.js";

const [label, notebook, reference, body, ...rest] = process.argv.slice(2);
if (process.platform !== "darwin" || !label || !notebook || !reference || !body || rest.length > 0) {
  console.error("Usage (macOS only): rehearse.js <label> <notebook> <verse> <text>");
  process.exit(2);
}
const dir = writerDir();
const result = await rehearseReferenceNote({ notebook, reference, body }, {
  ...systemDeps(dir),
  ui: createRehearsalHelper(),
  settings: () => loadSettings(dir, true),
  approve: (request) => askOwner(request, rehearsalDialog(label)),
});
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.result === "boundary_reached" ? 0 : 1;
