#!/usr/bin/env node
// The separate endpoint through which ChatGPT can read notes and books, and ask for
// changes to notes. It listens on this Mac only, answers nobody without a secret, and
// cannot approve anything: the owner's window is the same as for local clients.
import { createLibrary, type Library } from "../library/library.js";
import { registerProviderTools } from "../tools/provider-tools.js";
import { startHttpTransport } from "../transports/start.js";
import { CONNECTIONS, identify } from "./remote-access.js";
import { ChangeRequests } from "./requests.js";
import { createNotesServer } from "./server.js";
import { writerDir } from "./settings.js";
import { isProgram } from "../services/program.js";
import { systemDeps, whenClosed } from "./system.js";

export const REMOTE_PORT = 3124;
export const REMOTE_PATH = "/mcp";

export async function startRemote(dir: string, requests: ChangeRequests, port = REMOTE_PORT, library?: Library) {
  return startHttpTransport(() => { throw new Error("unreachable"); }, {
    port, path: REMOTE_PATH,
    sessionKey: (request) => request.headers.authorization,
    authorize: (request) => {
      const connection = identify(dir, request.headers.authorization);
      return connection && (() => {
        const server = createNotesServer({ requests, library, source: CONNECTIONS[connection], remote: true });
        registerProviderTools(server);
        return server;
      });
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
  const library = createLibrary(dir);
  const http = await startRemote(dir, requests, REMOTE_PORT, library);
  console.error(`Logos notes endpoint ready at http://127.0.0.1:${REMOTE_PORT}${REMOTE_PATH}`);
  // Once, however often it is asked: a second signal must not end a change or a read half way.
  whenClosed().addEventListener("abort", () => {
    http.close();
    ending.abort();
    void Promise.all([requests.idle(), library.close()]).finally(() => process.exit(0));
  });
}
