import { execFile } from "child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { promisify } from "util";
import { lastingNodePath } from "../services/program.js";
import { buildSwift } from "./swift-build.js";
import { Stop } from "./types.js";

const run = promisify(execFile);
export const ENDPOINT_LABEL = "local.logos-notes.endpoint";
export const APP_NAME = "Logos Notes.app";

export interface EndpointPlaces {
  /** The folder for the app. */
  apps: string;
  agents: string;
  logs: string;
  /** The Node program and script the app runs. */
  node: string;
  script: string;
}
export const endpointPlaces = (home = homedir()): EndpointPlaces => ({
  apps: join(home, "Applications"), agents: join(home, "Library", "LaunchAgents"), logs: join(home, "Library", "Logs", "logos-notes"),
  node: lastingNodePath(), script: join(dirname(fileURLToPath(import.meta.url)), "remote.js"),
});

/**
 * A small app that only runs the endpoint. macOS gives Accessibility access to
 * an app and what it starts, so this keeps that access away from the tunnel
 * and from every other Node program. Both paths are part of the program, so
 * changing them changes the app, and macOS asks again.
 */
export const appSource = (node: string, script: string) => String.raw`
import Foundation

let child = Process()
child.executableURL = URL(fileURLWithPath: ${JSON.stringify(node)})
child.arguments = [${JSON.stringify(script)}]
child.standardInput = FileHandle.nullDevice
var sources: [DispatchSourceSignal] = []
for number in [SIGTERM, SIGINT] {
  signal(number, SIG_IGN)
  let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
  source.setEventHandler { child.terminate() }
  source.resume()
  sources.append(source)
}
do { try child.run() } catch { FileHandle.standardError.write(Data("The endpoint could not be started.\n".utf8)); exit(1) }
child.waitUntilExit()
exit(child.terminationStatus)
`;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${body}
</dict></plist>
`;
const pair = (key: string, value: string) => `  <key>${key}</key><string>${escape(value)}</string>`;

/** Builds the app and its launch file. Starts nothing. */
export async function writeEndpoint(places: EndpointPlaces, cache?: string): Promise<{ app: string; agent: string }> {
  if (!existsSync(places.script)) throw new Stop("not_built", `${places.script} is missing. Build or install the package first.`);
  const program = await buildSwift("logos-notes-app", appSource(places.node, places.script), [], cache);
  const app = join(places.apps, APP_NAME), temp = `${app}.new`;
  const agent = join(places.agents, `${ENDPOINT_LABEL}.plist`);
  for (const dir of [places.apps, places.agents, places.logs]) mkdirSync(dir, { recursive: true });
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(join(temp, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(temp, "Contents", "Info.plist"), plist([
    pair("CFBundleIdentifier", "local.logos-notes"), pair("CFBundleName", "Logos Notes"), pair("CFBundleExecutable", "logos-notes"),
    pair("CFBundlePackageType", "APPL"), "  <key>LSUIElement</key><true/>",
  ].join("\n")));
  await run("/bin/cp", [program, join(temp, "Contents", "MacOS", "logos-notes")]);
  await run("/usr/bin/codesign", ["--force", "--sign", "-", temp]);
  // The same app is left alone, because macOS ties its access to the signature.
  if (!existsSync(app) || (await signature(app)) !== (await signature(temp))) {
    rmSync(app, { recursive: true, force: true });
    renameSync(temp, app);
  } else rmSync(temp, { recursive: true, force: true });
  writeFileSync(agent, plist([
    pair("Label", ENDPOINT_LABEL), `  <key>ProgramArguments</key><array><string>${escape(join(app, "Contents", "MacOS", "logos-notes"))}</string></array>`,
    "  <key>RunAtLoad</key><true/>", "  <key>KeepAlive</key><true/>", "  <key>ThrottleInterval</key><integer>10</integer>",
    // Time to finish and check a change that is under way.
    "  <key>ExitTimeOut</key><integer>150</integer>",
    pair("StandardErrorPath", join(places.logs, "endpoint.log")),
  ].join("\n")), { mode: 0o600 });
  return { app, agent };
}
const signature = (app: string) => run("/usr/bin/codesign", ["-dvvv", app]).then(({ stderr }) => stderr.match(/^CDHash=(.*)$/m)?.[1] ?? "", () => "none");

const domain = () => `gui/${process.getuid!()}`;
export async function startEndpoint(agent: string): Promise<void> {
  await run("/bin/launchctl", ["bootout", `${domain()}/${ENDPOINT_LABEL}`]).catch(() => {});
  // The old endpoint may take a moment to end, and macOS refuses the new one until then.
  for (let attempt = 1; ; attempt++) {
    try {
      await run("/bin/launchctl", ["bootstrap", domain(), agent]);
      return;
    } catch (error) {
      if (attempt === 20) throw error;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
/** Stops the endpoint now and after a restart, and removes its app. */
export async function removeEndpoint(places: EndpointPlaces): Promise<void> {
  await run("/bin/launchctl", ["bootout", `${domain()}/${ENDPOINT_LABEL}`]).catch(() => {});
  rmSync(join(places.agents, `${ENDPOINT_LABEL}.plist`), { force: true });
  rmSync(join(places.apps, APP_NAME), { recursive: true, force: true });
}
