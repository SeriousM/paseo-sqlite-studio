import type { RpcInput, RpcOutput, SubscriptionEvent } from "@getpaseo/plugin";
import { createElement, useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { usePaseo, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import type {
  cellSchema,
  filterSchema,
  keyValueSchema,
  rowQueryResultSchema,
  sortSchema,
  sqliteOpenResultSchema,
  writeValueSchema,
  columnAssignmentSchema,
} from "../shared/contracts";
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
  readStats,
  saveBlob,
  readRows,
  readSchema,
  startJob,
  updateRow,
  watchJob,
} from "../shared/contracts";

export type Cell = z.infer<typeof cellSchema>;
export type KeyValue = z.infer<typeof keyValueSchema>;
export type RowQueryResult = z.infer<typeof rowQueryResultSchema>;
export type OpenResult = z.infer<typeof sqliteOpenResultSchema>;
export type Filter = z.infer<typeof filterSchema>;
export type Sort = z.infer<typeof sortSchema>;
export type OpenedDatabase = Extract<OpenResult, { ok: true }>;

export type SchemaResult = RpcOutput<typeof readSchema>;
export type ObjectSummary = SchemaResult["objects"][number];
export type ObjectDetail = RpcOutput<typeof readObject>;
export type ColumnMeta = ObjectDetail["columns"][number];
export type DirectoryListing = RpcOutput<typeof listDirectory>;
export type CellValue = RpcOutput<typeof readCell>;
export type DatabaseInfo = OpenedDatabase["info"];
export type ColumnStats = RpcOutput<typeof readStats>;
export type JobStatus = SubscriptionEvent<typeof watchJob>;
export type JobResult = NonNullable<JobStatus["result"]>;
export type JobRequest = RpcInput<typeof startJob>;
export type WriteValue = z.infer<typeof writeValueSchema>;
export type ColumnAssignment = z.infer<typeof columnAssignmentSchema>;

export interface RowRequest {
  object: string;
  limit: number;
  offset?: number;
  cursor?: KeyValue[] | null;
  sort?: Sort[];
  filters?: Filter[];
  search?: string;
  columns?: string[];
  countExact?: boolean;
}

export function useOpenDatabase() {
  const open = useRpc(openDatabase);
  return useMutation({ mutationFn: (input: { path: string; mode?: "direct" | "snapshot" }) => open(input) });
}

export function useCloseDatabase() {
  const close = useRpc(closeDatabase);
  return useMutation({ mutationFn: (handleId: string) => close({ handleId }) });
}

export function useDirectory(hostId: string, path: string | null) {
  const list = useRpc(listDirectory);
  return useQuery({
    queryKey: ["sqlite", hostId, "directory", path],
    enabled: path !== null && path.length > 0,
    queryFn: () => list({ path: path ?? "" }),
  });
}

export function useSchema(hostId: string, handleId: string | null) {
  const schema = useRpc(readSchema);
  return useQuery({
    queryKey: ["sqlite", hostId, "schema", handleId],
    enabled: handleId !== null,
    queryFn: () => schema({ handleId: handleId ?? "" }),
  });
}

export function useObjectDetail(hostId: string, handleId: string | null, name: string | null) {
  const read = useRpc(readObject);
  return useQuery({
    queryKey: ["sqlite", hostId, "object", handleId, name],
    enabled: handleId !== null && name !== null,
    queryFn: () => read({ handleId: handleId ?? "", name: name ?? "" }),
  });
}

/**
 * `refreshKey` is part of the cache key, not of the request: bumping it refetches
 * the same page after a write without sending an extra field to the daemon.
 */
export function useRows(
  hostId: string,
  handleId: string | null,
  request: RowRequest,
  refreshKey = 0,
  enabled = true,
) {
  const rows = useRpc(readRows);
  return useQuery({
    queryKey: ["sqlite", hostId, "rows", handleId, request, refreshKey],
    enabled: handleId !== null && enabled,
    queryFn: () => rows({ handleId: handleId ?? "", ...request }),
    // Row data changes on disk, not on a schedule: refetch only when asked.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 5 * 60 * 1000,
  });
}

export function useCellValue() {
  const cell = useRpc(readCell);
  return useMutation({
    mutationFn: (input: { handleId: string; object: string; column: string; key: KeyValue[] }) => cell(input),
  });
}

export interface JobRunner {
  status: JobStatus | null;
  running: boolean;
  /** Follows the running job; render it anywhere in the component using the runner. */
  watcher: ReactElement | null;
  start: (input: JobRequest) => Promise<void>;
  cancel: () => Promise<void>;
  reset: () => void;
}

function failedStatus(kind: JobRequest["kind"], jobId: string, error: unknown, startedAt = Date.now()): JobStatus {
  return {
    jobId,
    kind,
    state: "failed",
    startedAt,
    elapsedMs: Date.now() - startedAt,
    result: null,
    error: error instanceof Error ? error.message : String(error),
  };
}

/** Subscribes to one job while mounted; the daemon pushes each change. */
function JobWatcher({ jobId, onStatus }: { jobId: string; onStatus: (status: JobStatus) => void }) {
  const subscription = useSubscription(watchJob, { jobId }, onStatus);
  const failed = subscription.status === "error" ? subscription.error : null;
  useEffect(() => {
    if (failed) onStatus(failedStatus("sql", jobId, failed));
  }, [failed, jobId, onStatus]);
  return null;
}

/** Starts a daemon-side job and follows it until it settles. */
export function useJobRunner(): JobRunner {
  const startJobRpc = useRpc(startJob);
  const cancelJobRpc = useRpc(cancelJob);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const onStatus = useCallback((next: JobStatus) => {
    // A late event from a job the user already replaced must not overwrite the new one.
    if (next.jobId !== jobIdRef.current) return;
    setStatus((previous) => (previous ? { ...next, kind: previous.kind } : next));
  }, []);

  const running = status?.state === "running";
  return {
    status,
    running,
    watcher: running && status ? createElement(JobWatcher, { key: status.jobId, jobId: status.jobId, onStatus }) : null,
    async start(input) {
      setStatus(null);
      try {
        const { jobId } = await startJobRpc(input);
        jobIdRef.current = jobId;
        setStatus({
          jobId,
          kind: input.kind,
          state: "running",
          startedAt: Date.now(),
          elapsedMs: 0,
          result: null,
          error: null,
        });
      } catch (error) {
        jobIdRef.current = null;
        setStatus(failedStatus(input.kind, "", error));
      }
    },
    async cancel() {
      const jobId = jobIdRef.current;
      if (jobId === null) return;
      // The watcher delivers the cancelled state.
      await cancelJobRpc({ jobId });
    },
    reset() {
      jobIdRef.current = null;
      setStatus(null);
    },
  };
}

export function useSetWriting() {
  const setWriting = useRpc(enableWriting);
  return useMutation({
    mutationFn: (input: { handleId: string; enabled: boolean }) => setWriting(input),
  });
}

export function useInsertRow() {
  const insert = useRpc(insertRow);
  return useMutation({
    mutationFn: (input: { handleId: string; object: string; values: ColumnAssignment[] }) => insert(input),
  });
}

export function useUpdateRow() {
  const update = useRpc(updateRow);
  return useMutation({
    mutationFn: (input: {
      handleId: string;
      object: string;
      key: KeyValue[];
      changes: ColumnAssignment[];
      expected?: ColumnAssignment[];
    }) => update(input),
  });
}

export function useDeleteRow() {
  const remove = useRpc(deleteRow);
  return useMutation({
    mutationFn: (input: {
      handleId: string;
      object: string;
      key: KeyValue[];
      expected?: ColumnAssignment[];
    }) => remove(input),
  });
}

/** Aggregates for one column over the current filters, computed on the daemon. */
export function useColumnStats(
  hostId: string,
  handleId: string,
  request: { object: string; column: string; filters: Filter[]; search: string },
  enabled: boolean,
) {
  const stats = useRpc(readStats);
  return useQuery({
    queryKey: ["sqlite", hostId, "stats", handleId, request],
    enabled: enabled && handleId.length > 0 && request.column.length > 0 && request.object.length > 0,
    queryFn: () =>
      stats({
        handleId,
        object: request.object,
        column: request.column,
        filters: request.filters,
        search: request.search,
      }),
  });
}

export function useSaveBlob() {
  const save = useRpc(saveBlob);
  return useMutation({
    mutationFn: (input: {
      handleId: string;
      object: string;
      column: string;
      key: KeyValue[];
      targetPath: string;
      overwrite?: boolean;
    }) => save(input),
  });
}

export interface WorkspaceStart {
  name: string;
  directory: string;
}

/**
 * Recent workspaces on this host, used as starting points for the file browser.
 * Recency is the workspace's own activity timestamp, not ours.
 */
export function useWorkspaceStarts(hostId: string, limit = 6) {
  const paseo = usePaseo();
  return useQuery({
    queryKey: ["sqlite", hostId, "workspaces", limit],
    queryFn: async (): Promise<WorkspaceStart[]> => {
      const result = await paseo.workspaces.list();
      const seen = new Set<string>();
      const starts: Array<WorkspaceStart & { activityAt: string }> = [];
      for (const workspace of result.entries) {
        if (workspace.background === true) continue;
        if (workspace.archivingAt) continue;
        const directory = workspace.workspaceDirectory ?? workspace.projectRootPath;
        if (!directory || seen.has(directory)) continue;
        seen.add(directory);
        starts.push({
          name: workspace.title ?? workspace.name,
          directory,
          activityAt: workspace.activityAt ?? "",
        });
      }
      return starts
        .sort((left, right) => right.activityAt.localeCompare(left.activityAt))
        .slice(0, limit)
        .map(({ name, directory }) => ({ name, directory }));
    },
    staleTime: 30_000,
  });
}
