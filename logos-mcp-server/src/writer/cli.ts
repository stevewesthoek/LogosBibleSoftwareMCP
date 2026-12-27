#!/usr/bin/env node
// The owner's command for turning changes on and off and choosing what is
// allowed. The MCP servers offer none of this.
import { isLimit, LIMITS, readLibrarySettings, saveLibrarySettings, usedToday } from "../library/limits.js";
import { acquireLock, Journal, onlyReading, requireOldJournalSettled } from "./journal.js";
import { findNotesDatabases, NotesDatabase } from "./notes-snapshot.js";
import { PERMISSIONS, type Permission } from "./operations.js";
import { endpointPlaces, removeEndpoint, startEndpoint, writeEndpoint } from "./endpoint.js";
import { CONNECTIONS, grantAccess, grantedConnections, isConnection, revokeAccess } from "./remote-access.js";
import { confirmReviewed, describeUnclear } from "./review.js";
import { readSettings, saveSettings, writerDir } from "./settings.js";
import { Stop, type AppStatus, type WriterSettings } from "./types.js";
import { REMOTE_PATH, REMOTE_PORT } from "./remote.js";
import { isProgram } from "../services/program.js";
import { createUi } from "./ui-helper.js";

export const USAGE = `logos-notes: choose what AI assistants may change in your Logos notes

  status                      show the settings and any request that needs you
  on | off                    turn changes on or off
  notebooks all               allow changes in every notebook
  notebooks add "TITLE"       allow changes in one notebook
  notebooks remove "TITLE"    stop allowing it
  changes KIND...             allow only these kinds: ${PERMISSIONS.join(", ")}
  work background             make changes while you go on in other apps (the default)
  work foreground             let Logos take over the screen, mouse and keyboard instead
  logos-version               accept the Logos version that is running now
  review                      show what an unclear change left behind
  review confirm              open a window to mark it as reviewed
  chatgpt install | remove    set up or remove the endpoint ChatGPT needs
  chatgpt on | off            accept or refuse changes asked for by ChatGPT
  chatgpt connect NAME        make a new secret for "personal" or "business"
  chatgpt disconnect NAME     refuse that connection, for reading too
  library                     show the limits for reading your books
  library chatgpt on | off    let ChatGPT read your books, or not
  library limit KIND NUMBER   change a limit: ${Object.entries(LIMITS).map(([kind, { start }]) => `${kind} (${start})`).join(", ")}

Every change still needs your approval in a window on this Mac.`;

const START: WriterSettings = { enabled: false, notebooks: [], changes: ["create"], logosVersions: [], remote: false };

export interface CliDeps {
  dir: string;
  databases: () => string[];
  status: () => Promise<AppStatus>;
  print: (line: string) => void;
  /** Sets up and starts the endpoint, and returns its app. */
  install: () => Promise<string>;
  remove: () => Promise<void>;
}

/** Runs one command and returns the exit code. */
export async function runCli(args: string[], deps: CliDeps): Promise<number> {
  const { dir, print } = deps;
  const [command, ...rest] = args;
  const settings = readSettings(dir) ?? START;
  const save = (change: Partial<WriterSettings>) => {
    const next = { ...settings, ...change };
    saveSettings(dir, next);
    show(next, deps);
    return 0;
  };
  const usage = () => {
    print(USAGE);
    return 2;
  };

  switch (command) {
    case undefined: case "help": case "--help":
      print(USAGE);
      return 0;
    case "status": {
      show(settings, deps);
      const open = new Journal(dir).unresolved();
      const old = earlierVersionProblem(dir);
      if (old) print(`Needs you: ${old}`);
      else print(open ? `Needs you: request ${open.id} has an unclear result. Run "logos-notes review".` : "Nothing needs review.");
      return 0;
    }
    case "on": case "off":
      if (rest.length) return usage();
      if (command === "on" && !settings.logosVersions.length) {
        print('First run "logos-notes logos-version" while Logos is open.');
        return 1;
      }
      return save({ enabled: command === "on" });
    case "notebooks": {
      const [action, title] = rest;
      if (action === "all" && rest.length === 1) return save({ notebooks: "all" });
      if (rest.length !== 2 || (action !== "add" && action !== "remove")) return usage();
      const listed = settings.notebooks === "all" ? [] : settings.notebooks;
      if (action === "remove") return save({ notebooks: listed.filter((n) => n !== title) });
      const [path, ...more] = deps.databases();
      if (!path || more.length) throw new Stop("account_unclear", "The notes of exactly one Logos account were not found.");
      const found = new NotesDatabase(path).notebooks().filter((b) => b.title === title);
      if (found.length !== 1) {
        print(`${found.length === 0 ? "No notebook is" : `${found.length} notebooks are`} called exactly "${title}". Nothing was changed.`);
        return 1;
      }
      return save({ notebooks: [...new Set([...listed, title])] });
    }
    case "changes": {
      if (!rest.length || rest.some((k) => !(PERMISSIONS as readonly string[]).includes(k))) return usage();
      return save({ changes: PERMISSIONS.filter((k) => rest.includes(k)) as Permission[] });
    }
    case "work": {
      if (rest.length !== 1 || (rest[0] !== "background" && rest[0] !== "foreground")) return usage();
      return save({ foreground: rest[0] === "foreground" ? true : undefined });
    }
    case "logos-version": {
      if (rest.length) return usage();
      const app = await deps.status();
      if (!app.running) throw new Stop("logos_not_running", "Open Logos first.");
      return save({ logosVersions: [app.version] });
    }
    case "chatgpt": {
      const [action, name] = rest;
      if ((action === "on" || action === "off") && rest.length === 1) return save({ remote: action === "on" });
      if (action === "install" && rest.length === 1) {
        print(`The endpoint is running. Now allow this app in System Settings > Privacy & Security > Accessibility:\n${await deps.install()}`);
        return 0;
      }
      if (action === "remove" && rest.length === 1) {
        await deps.remove();
        print("The endpoint is stopped and removed. ChatGPT cannot reach your notes through it.");
        return 0;
      }
      if (rest.length !== 2 || !isConnection(name)) return usage();
      if (action === "connect") {
        const path = grantAccess(dir, name);
        print(`Made a new secret for ${CONNECTIONS[name]}, in a file only you can read. Start its tunnel with:`);
        print(`  --mcp.server-url "url=http://127.0.0.1:${REMOTE_PORT}${REMOTE_PATH}"`);
        for (const flag of ["--mcp.extra-headers", "--mcp.discovery-extra-headers"]) print(`  ${flag} "Authorization: file:${path}"`);
        return 0;
      }
      if (action !== "disconnect") return usage();
      revokeAccess(dir, name);
      print(`${CONNECTIONS[name]} is no longer accepted.`);
      return 0;
    }
    case "library": {
      const library = readLibrarySettings(dir), [action, what, amount] = rest;
      if (action === "chatgpt" && rest.length === 2 && (what === "on" || what === "off")) saveLibrarySettings(dir, { ...library, chatgpt: what === "on" });
      else if (action === "limit" && rest.length === 3 && isLimit(what)) {
        const { least, most } = LIMITS[what], wanted = Number(amount);
        if (!Number.isInteger(wanted) || wanted < least || wanted > most) {
          print(`This limit can be from ${least} to ${most}. Nothing was changed.`);
          return 1;
        }
        saveLibrarySettings(dir, { ...library, [what]: wanted });
      } else if (rest.length) return usage();
      const now = readLibrarySettings(dir);
      print(`Assistants on this Mac can read your books. ChatGPT: ${now.chatgpt ? "ON" : "off"}`);
      print(`Limit answer:     ${now.answer} characters of book text`);
      print(`Limit comparison: ${now.comparison} books`);
      print(`Limit day:        ${now.day} characters of book text, ${usedToday(dir)} used today`);
      return 0;
    }
    case "review": {
      if (rest.length > 1 || (rest.length === 1 && rest[0] !== "confirm")) return usage();
      const release = await acquireLock(dir);
      if (!release && await onlyReading(dir)) throw new Stop("busy", "A book is being read in Logos right now. Try again in a moment.");
      if (!release) throw new Stop("busy", "A request is running. Try again when it has finished.");
      try {
        const journal = new Journal(dir);
        journal.closeInterrupted();
        const open = journal.unresolved();
        if (!open) {
          const old = earlierVersionProblem(dir);
          if (old) {
            print(old);
            return 1;
          }
          print("Nothing needs review.");
          return 0;
        }
        print(describeUnclear(open, journal, deps.databases()).join("\n"));
        if (!rest.length) return 0;
        const answer = await confirmReviewed(open, journal, deps.databases());
        print(answer === "approved" ? "Recorded. New requests are allowed again." : `Not recorded (${answer}). New requests still wait.`);
        return answer === "approved" ? 0 : 1;
      } finally {
        await release();
      }
    }
    default:
      return usage();
  }
}

function earlierVersionProblem(dir: string): string | null {
  try {
    requireOldJournalSettled(dir);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function show(s: WriterSettings, { dir, print }: CliDeps): void {
  print(`Changes:         ${s.enabled ? "ON" : "off"}`);
  print(`Notebooks:       ${s.notebooks === "all" ? "all" : s.notebooks.map((n) => `"${n}"`).join(", ") || "none"}, and any created through this tool`);
  print(`Kinds of change: ${s.changes.join(", ") || "none"}`);
  print(`Works in:        ${s.foreground ? "the foreground. Logos takes over the screen, mouse and keyboard" : "the background"}`);
  print(`Logos version:   ${s.logosVersions.join(", ") || "none accepted"}`);
  print(`ChatGPT:         ${s.remote ? "ON" : "off"}; connections: ${grantedConnections(dir).join(", ") || "none"}`);
}

if (isProgram(import.meta.url)) {
  const ui = createUi();
  const deps: CliDeps = {
    dir: writerDir(), databases: findNotesDatabases, print: console.log,
    status: async () => {
      await ui.prepare("background");
      return ui.status();
    },
    install: async () => {
      const { app, agent } = await writeEndpoint(endpointPlaces());
      await startEndpoint(agent);
      return app;
    },
    remove: () => removeEndpoint(endpointPlaces()),
  };
  runCli(process.argv.slice(2), deps).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
