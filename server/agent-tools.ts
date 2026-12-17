import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { defineAgentTool, type AgentToolDefinition, type AgentToolResult } from "@getpaseo/plugin/server";
import { cellText, describeObject, markdownTable } from "./attachments";
import type { DatabaseEntry, SqliteEngine } from "./engine";
import { listObjects } from "./schema";
import { runQueriesInWorker } from "./sql-worker";

/** Rows an agent gets back by default, and at most. */
const DEFAULT_ROWS = 50;
const MAX_ROWS = 500;
/** Characters of tool output; the rest is cut so one query cannot flood the context. */
const MAX_OUTPUT_CHARS = 24_000;
/** Scan time before a query reports what it has; the hard ceiling stops it outright. */
const QUERY_BUDGET_MS = 20_000;
const QUERY_CEILING_MS = 60_000;

const pathField = z
  .string()
  .min(1)
  .describe("Path to the SQLite file; relative paths resolve against your working directory.");

function clip(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… (output cut at ${MAX_OUTPUT_CHARS} characters)` : text;
}

/**
 * Opens a file for one tool call: read-only, and through a snapshot copy when another
 * process holds a write lock, as the screen does. The handle is closed afterwards.
 */
async function withDatabase(
  engine: SqliteEngine,
  cwd: string,
  path: string,
  use: (entry: DatabaseEntry) => Promise<AgentToolResult>,
): Promise<AgentToolResult> {
  const absolute = isAbsolute(path) ? path : resolve(cwd, path);
  let outcome = await engine.open(absolute, "direct");
  if (!outcome.ok && outcome.error.canSnapshot) outcome = await engine.open(absolute, "snapshot");
  if (!outcome.ok) return { isError: true, text: `${outcome.error.message} (${absolute})` };
  try {
    return await use(outcome.entry);
  } finally {
    engine.close(outcome.entry.handleId);
  }
}

export function createAgentTools(engine: SqliteEngine): AgentToolDefinition[] {
  const schema = defineAgentTool({
    name: "sqlite_schema",
    title: "SQLite schema",
    description:
      "Describe a SQLite database read-only. Without `object`, lists its tables, views and their columns. " +
      "With `object`, returns that table's DDL, columns, keys, indexes, foreign keys and a few sample rows.",
    input: z.object({
      path: pathField,
      object: z.string().min(1).optional().describe("Table or view to describe in detail."),
    }),
    async execute({ path, object }, { agent }) {
      return withDatabase(engine, agent.cwd, path, async (entry) => {
        if (object) {
          const text = await describeObject(engine, entry.handleId, object);
          return text === null ? { isError: true, text: `No table or view named ${object}.` } : { text: clip(text) };
        }
        const objects = listObjects(entry.db).filter(
          (item) => item.kind === "table" || item.kind === "view" || item.kind === "virtual-table",
        );
        if (objects.length === 0) return { text: "The database has no tables or views." };
        const lines = objects.map((item) => {
          const columns = entry.db
            .prepare("select name, type, pk from pragma_table_info(?)")
            .all(item.name) as Array<{ name: string; type: string; pk: number }>;
          const list = columns.map((column) => `${column.name}${column.type ? ` ${column.type}` : ""}${column.pk > 0 ? " pk" : ""}`);
          return `- ${item.name} (${item.kind}): ${list.join(", ")}`;
        });
        const snapshot = entry.snapshotPath ? "\n\nRead from a snapshot copy because the file is locked for writing." : "";
        return { text: clip(`${lines.join("\n")}${snapshot}`) };
      });
    },
  });

  const query = defineAgentTool({
    name: "sqlite_query",
    title: "SQLite query",
    description:
      "Run one read-only SQL statement against a SQLite file and get the rows as a Markdown table. " +
      "The file is opened read-only, so writes fail. Long text is shortened and blobs are described, not returned.",
    input: z.object({
      path: pathField,
      sql: z.string().min(1).max(100_000).describe("A single read statement, such as SELECT or PRAGMA."),
      limit: z.number().int().min(1).max(MAX_ROWS).optional().describe(`Rows to return, ${DEFAULT_ROWS} by default.`),
    }),
    async execute({ path, sql, limit }, { agent, signal }) {
      return withDatabase(engine, agent.cwd, path, async (entry) => {
        const run = runQueriesInWorker({
          path: entry.snapshotPath ?? entry.path,
          queries: [
            {
              id: "query",
              sql,
              params: [],
              limit: limit ?? DEFAULT_ROWS,
              rowColumns: [],
              keyColumns: [],
              cursorColumns: [],
              budgetMs: QUERY_BUDGET_MS,
            },
          ],
          ceilingMs: QUERY_CEILING_MS,
        });
        const abort = () => run.terminate();
        signal.addEventListener("abort", abort, { once: true });
        try {
          const result = (await run.result).query;
          if (!result) return { isError: true, text: "The query returned no result." };
          if (result.columns.length === 0) return { text: "The statement returned no rows." };
          const notes: string[] = [`${result.rows.length} row${result.rows.length === 1 ? "" : "s"}`];
          if (result.hasMore) notes.push(`more rows exist; raise limit (max ${MAX_ROWS}) or narrow the query`);
          if (result.budgetExceeded) notes.push("the scan hit its time budget");
          const table = markdownTable(
            result.columns.map((column) => column.name),
            result.rows.map((row) => row.map(cellText)),
          );
          return { text: clip(`${table}\n\n(${notes.join("; ")})`) };
        } catch (error) {
          return { isError: true, text: error instanceof Error ? error.message : String(error) };
        } finally {
          signal.removeEventListener("abort", abort);
        }
      });
    },
  });

  return [schema, query];
}
