import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentToolContext, AgentToolDefinition } from "@getpaseo/plugin/server";
import { afterEach, describe, expect, it } from "vitest";
import { createAgentTools } from "../server/agent-tools";
import { SqliteEngine } from "../server/engine";

const directories: string[] = [];
const engines: SqliteEngine[] = [];

function fixture(): { tools: AgentToolDefinition[]; directory: string; engine: SqliteEngine } {
  const directory = mkdtempSync(join(tmpdir(), "paseo-sqlite-tools-"));
  directories.push(directory);
  const db = new DatabaseSync(join(directory, "shop.db"));
  db.exec(`
    create table customers(id integer primary key, name text not null);
    create view names as select name from customers;
    insert into customers(name) values ('ada'), ('grace'), ('linus');
  `);
  db.close();
  const engine = new SqliteEngine();
  engines.push(engine);
  return { tools: createAgentTools(engine), directory, engine };
}

function call(tools: AgentToolDefinition[], name: string, input: unknown, cwd: string) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const context = { agent: { cwd }, signal: new AbortController().signal } as unknown as AgentToolContext;
  return tool.execute(tool.input.parse(input), context);
}

afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("agent tools", () => {
  it("lists tables and views with their columns, resolving paths against the agent cwd", async () => {
    const { tools, directory } = fixture();
    const result = await call(tools, "sqlite_schema", { path: "shop.db" }, directory);
    expect(result.isError).toBeUndefined();
    expect(result.text).toContain("- customers (table): id INTEGER pk, name TEXT");
    expect(result.text).toContain("- names (view): name");
  });

  it("describes one object in detail", async () => {
    const { tools, directory } = fixture();
    const result = await call(tools, "sqlite_schema", { path: "shop.db", object: "customers" }, directory);
    expect(result.text).toContain("CREATE TABLE customers");
    expect(result.text).toContain("Sample rows");
  });

  it("runs a read query and says when more rows exist", async () => {
    const { tools, directory } = fixture();
    const result = await call(tools, "sqlite_query", { path: "shop.db", sql: "select name from customers order by id", limit: 2 }, directory);
    expect(result.text).toContain("| name |");
    expect(result.text).toContain("| ada |");
    expect(result.text).not.toContain("linus");
    expect(result.text).toMatch(/2 rows; more rows exist/);
  });

  it("refuses writes", async () => {
    const { tools, directory } = fixture();
    const result = await call(tools, "sqlite_query", { path: "shop.db", sql: "delete from customers" }, directory);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/readonly|read-only/i);
  });

  it("reports a missing file as a tool error and leaves no handle open", async () => {
    const { tools, directory, engine } = fixture();
    const result = await call(tools, "sqlite_schema", { path: "missing.db" }, directory);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/No such file/);
    await call(tools, "sqlite_schema", { path: "shop.db" }, directory);
    expect(engine.list()).toHaveLength(0);
  });
});
