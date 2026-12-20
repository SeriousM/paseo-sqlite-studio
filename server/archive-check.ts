import { basename, relative, resolve, isAbsolute } from "node:path";
import type { PluginArchiveWarning } from "@getpaseo/plugin/server";
import type { SqliteEngine } from "./engine";
import type { JobRegistry } from "./jobs";

/** True when `path` is `directory` or lies below it. */
export function isInside(directory: string, path: string): boolean {
  const offset = relative(resolve(directory), resolve(path));
  return offset === "" || (!offset.startsWith("..") && !isAbsolute(offset));
}

/**
 * What archiving a workspace would cut off: an export still writing into it, or a database in it
 * that is open for editing. Archiving a worktree deletes its folder, and Restore brings back neither.
 */
export function archiveWarnings(engine: SqliteEngine, jobs: JobRegistry, cwd: string): PluginArchiveWarning[] {
  const warnings: PluginArchiveWarning[] = [];
  for (const job of jobs.runningExports()) {
    if (!isInside(cwd, job.targetPath)) continue;
    warnings.push({
      code: "export.running",
      message: `An export of ${job.object} is still writing ${basename(job.targetPath)} in this workspace and would be cut off.`,
    });
  }
  const writable = engine.list().filter((entry) => !entry.readOnly && isInside(cwd, entry.path));
  for (const entry of writable) {
    warnings.push({
      code: "database.writable",
      message: `${basename(entry.path)} is open for editing in SQLite Studio. Close it or switch editing off before archiving.`,
    });
  }
  return warnings;
}

/** Releases handles on files in an archived workspace so its folder can be removed. */
export function closeHandlesInside(engine: SqliteEngine, cwd: string): number {
  let closed = 0;
  for (const entry of engine.list()) {
    if (isInside(cwd, entry.path) && engine.close(entry.handleId)) closed += 1;
  }
  return closed;
}
