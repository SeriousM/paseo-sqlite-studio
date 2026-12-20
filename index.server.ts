import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createAgentTools } from "./server/agent-tools";
import { archiveWarnings, closeHandlesInside } from "./server/archive-check";
import { searchSqliteObjects } from "./shared/attachment";
import { viewerSettings } from "./shared/settings";
import { searchAttachments } from "./server/attachments";
import { SqliteEngine } from "./server/engine";
import { JobRegistry, type JobStatus } from "./server/jobs";
import {
  cancelJobOf,
  closeHandle,
  deleteRowIn,
  insertRowIn,
  listPath,
  openPath,
  readCellOf,
  readObjectOf,
  readRowsOf,
  readSchemaOf,
  readStatsOf,
  saveBlobOf,
  setWriting,
  startJobOf,
  updateRowIn,
} from "./server/handlers";
import {
  cancelJob,
  closeDatabase,
  deleteRow,
  enableWriting,
  insertRow,
  listDirectory,
  openDatabase,
  readCell,
  readObject,
  readRows,
  readSchema,
  readStats,
  saveBlob,
  startJob,
  updateRow,
  watchJob,
} from "./shared/contracts";

/** Elapsed-time refresh for a running job. */
const JOB_TICK_MS = 500;

function exportNotification(status: JobStatus) {
  const result = status.result?.kind === "export" ? status.result : null;
  const open = { type: "screen" as const, screenId: "sqlite" };
  if (status.state === "failed" || result === null) {
    return { title: "SQLite export failed", body: status.error ?? "The export stopped.", key: `export:${status.jobId}`, open };
  }
  const rows = `${result.rows.toLocaleString("en-US")} row${result.rows === 1 ? "" : "s"}`;
  const capped = result.truncated ? " It stopped at the row cap." : "";
  return { title: "SQLite export finished", body: `${rows} written to ${result.path}.${capped}`, key: `export:${status.jobId}`, open };
}

export default function contribute(server: PluginServerContext) {
  const engine = new SqliteEngine();
  // Nobody sees an export finish when they left the screen: tell them instead.
  const jobs = new JobRegistry(engine, (status, watched) => {
    if (watched || status.kind !== "export" || status.state === "cancelled") return;
    void server.notifications
      .send(exportNotification(status))
      .catch((error: unknown) => console.error("[sqlite] notification failed", error));
  });
  const settings = server.registerSettings(viewerSettings);
  const agentTools = createAgentTools(engine);

  server.addHook("workspace.archive.before", async ({ workspace }) => {
    const warnings = archiveWarnings(engine, jobs, workspace.cwd);
    return warnings.length > 0 ? { warnings } : undefined;
  });
  server.addHook("workspace.archive.after", async ({ workspace }) => {
    closeHandlesInside(engine, workspace.cwd);
  });

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose === "history" || !request.capabilities.tools) return;
    const current = await settings.read();
    if (current.status === "ready" && !current.values.agentTools) return;
    const blocked = new Set(request.capabilities.disabledTools);
    const tools = agentTools.filter((tool) => !blocked.has(tool.name));
    if (tools.length === 0) return;
    return { ...request, tools: [...request.tools, ...tools] };
  });

  server.handle(searchSqliteObjects, async ({ query }) => {
    const current = await settings.read();
    const recentPaths = current.status === "ready" ? current.values.recentPaths : [];
    return searchAttachments(engine, recentPaths, query);
  });

  server.handle(listDirectory, (input) => listPath(input));
  server.handle(openDatabase, (input) => openPath(engine, input));
  server.handle(closeDatabase, (input) => closeHandle(engine, input));
  server.handle(readSchema, (input) => readSchemaOf(engine, input));
  server.handle(readObject, (input) => readObjectOf(engine, input));
  server.handle(readRows, (input) => readRowsOf(engine, input));
  server.handle(readCell, (input) => readCellOf(engine, input));
  server.handle(readStats, (input) => readStatsOf(engine, input));
  server.handle(saveBlob, (input) => saveBlobOf(engine, input));
  server.handle(startJob, (input) => startJobOf(jobs, input));
  server.handle(watchJob, ({ jobId }, { push }) => {
    const send = (status: JobStatus) => void push(status).catch(() => {});
    send(jobs.poll(jobId));
    const stop = jobs.watch(jobId, send);
    // Keeps the elapsed time moving while the job runs; settled states arrive through watch.
    const tick = setInterval(() => {
      const status = jobs.poll(jobId);
      if (status.state === "running") send(status);
    }, JOB_TICK_MS);
    return () => {
      clearInterval(tick);
      stop();
    };
  });
  server.handle(cancelJob, (input) => cancelJobOf(jobs, input));
  server.handle(enableWriting, (input) => setWriting(engine, input));
  server.handle(insertRow, (input) => insertRowIn(engine, input));
  server.handle(updateRow, (input) => updateRowIn(engine, input));
  server.handle(deleteRow, (input) => deleteRowIn(engine, input));

  return () => {
    jobs.dispose();
    engine.dispose();
  };
}
