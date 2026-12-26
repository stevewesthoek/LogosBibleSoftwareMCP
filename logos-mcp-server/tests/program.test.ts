import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isProgram, lastingNodePath } from "../src/services/program.js";

let dir: string;
const started = process.argv[1];
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), "program-"))); });
afterEach(() => { process.argv[1] = started; rmSync(dir, { recursive: true, force: true }); });

describe("isProgram", () => {
  it("recognises the program by its path and through npm's link, and nothing else", () => {
    const file = join(dir, "index.js"), link = join(dir, "logos-mcp");
    writeFileSync(file, "");
    symlinkSync(file, link);
    const url = pathToFileURL(file).href;
    for (const path of [file, link]) { process.argv[1] = path; expect(isProgram(url)).toBe(true); }
    process.argv[1] = started;
    expect(isProgram(url)).toBe(false);
  });
});

describe("lastingNodePath", () => {
  it("prefers the link to the running Node over its versioned path", () => {
    for (const name of ["26.1", "bin", "other"]) mkdirSync(join(dir, name));
    writeFileSync(join(dir, "26.1", "node"), "");
    writeFileSync(join(dir, "other", "node"), "");
    symlinkSync(join(dir, "26.1", "node"), join(dir, "bin", "node"));
    const running = join(dir, "26.1", "node");
    expect(lastingNodePath(`${dir}/none:${dir}/other:${dir}/bin`, running)).toBe(join(dir, "bin", "node"));
    expect(lastingNodePath(`${dir}/other`, running)).toBe(running);
  });
});
