#!/usr/bin/env node
// The separate endpoint through which ChatGPT can read notes and ask for
// changes. It listens on this Mac only, answers nobody without a secret, and
// cannot approve anything: the owner's window is the same as for local clients.
import { startHttpTransport } from "../transports/start.js";
import { CONNECTIONS, identify } from "./remote-access.js";
import { ChangeRequests } from "./requests.js";
import { createNotesServer } from "./server.js";
import { writerDir } from "./settings.js";
import { isProgram } from "../services/program.js";
import { systemDeps } from "./system.js";

export const REMOTE_PORT = 3124;
export const REMOTE_PATH = "/mcp";

export async function startRemote(dir: string, requests: ChangeRequests, port = REMOTE_PORT) {
  return startHttpTransport(() => { throw new Error("unreachable"); }, {
    port, path: REMOTE_PATH,
    authorize: (request) => {
      const connection = identify(dir, request.headers.authorization);
      return connection && (() => createNotesServer({ requests, source: CONNECTIONS[connection], remote: true }));
    },
  });
}

if (isProgram(import.meta.url)) {
  if (process.platform !== "darwin") {
    console.error("Changing Logos notes works only on macOS.");
    process.exit(1);
  }
  const dir = writerDir();
  const ending = new AbortController();
  const requests = new ChangeRequests(systemDeps(dir), ending.signal);
  const http = await startRemote(dir, requests);
  console.error(`Logos notes endpoint ready at http://127.0.0.1:${REMOTE_PORT}${REMOTE_PATH}`);
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      http.close();
      ending.abort();
      void requests.idle().finally(() => process.exit(0));
    });
  }
}
