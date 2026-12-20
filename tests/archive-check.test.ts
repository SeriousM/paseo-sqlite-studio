import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { archiveWarnings, closeHandlesInside, isInside } from "../server/archive-check";
import { SqliteEngine } from "../server/engine";
import { JobRegistry } from "../server/jobs";

const cleanups: Array<() => void> = [];

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), "paseo-sqlite-archive-"));
  const workspace = join(root, "worktree");
  const other = join(root, "elsewhere");
  mkdirSync(workspace);
  mkdirSync(other);
  const path = join(workspace, "app.db");
  const db = new DatabaseSync(path);
  db.exec("create table items(id integer primary key, name text); begin;");
  const insert = db.prepare("insert into items(name) values (?)");
  for (let index = 0; index < 400_000; index += 1) insert.run(`item-${index}`);
  db.exec("commit");
  db.close();
  const engine = new SqliteEngine();
  const jobs = new JobRegistry(engine);
  cleanups.push(() => {
    jobs.dispose();
    engine.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const opened = await engine.open(path);
  if (!opened.ok) throw new Error("fixture did not open");
  return { engine, jobs, workspace, other, handleId: opened.entry.handleId };
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("archive check", () => {
  it("matches paths inside a directory and nothing beside it", () => {
    expect(isInside("/w/a", "/w/a/x.db")).toBe(true);
    expect(isInside("/w/a", "/w/a")).toBe(true);
    expect(isInside("/w/a", "/w/ab/x.db")).toBe(false);
    expect(isInside("/w/a", "/w/x.db")).toBe(false);
  });

  it("stays quiet for a read-only database", async () => {
    const { engine, jobs, workspace } = await fixture();
    expect(archiveWarnings(engine, jobs, workspace)).toEqual([]);
  });

  it("warns about a database open for editing", async () => {
    const { engine, jobs, workspace, other, handleId } = await fixture();
    engine.setWritable(handleId, true);
    const warnings = archiveWarnings(engine, jobs, workspace);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: "database.writable" });
    expect(warnings[0]?.message).toContain("app.db");
    expect(archiveWarnings(engine, jobs, other)).toEqual([]);
  });

  it("warns about an export still writing into the workspace", async () => {
    const { engine, jobs, workspace, other, handleId } = await fixture();
    jobs.start({ kind: "export", handleId, object: "items", format: "json", targetPath: join(workspace, "items.json") });
    const warnings = archiveWarnings(engine, jobs, workspace);
    expect(warnings.map((warning) => warning.code)).toContain("export.running");
    expect(archiveWarnings(engine, jobs, other)).toEqual([]);
  });

  it("closes handles on files in an archived workspace", async () => {
    const { engine, workspace, other } = await fixture();
    expect(closeHandlesInside(engine, other)).toBe(0);
    expect(closeHandlesInside(engine, workspace)).toBe(1);
    expect(engine.list()).toHaveLength(0);
  });
});
