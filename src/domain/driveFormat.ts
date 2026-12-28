import type { Project, SyncMetadata, Tag, Task } from '../db';
import type { MaintenanceLog, Thing, Trigger } from './types';

export interface DriveFolderSnapshot {
  version: number;
  exported_at: string;
  things: Thing[];
  triggers: Trigger[];
  /** Map of relative filename like "2026-desktop.jsonl" -> JSONL string */
  logFiles: Record<string, string>;
  tasksBundle?: {
    tasks: Task[];
    projects: Project[];
    tags: Tag[];
  };
}

/**
 * Last-Write-Wins merge by UUID + updated_at ISO timestamp.
 * Preserves soft-delete tombstones cleanly across devices.
 */
export function mergeByUpdatedAt<T extends SyncMetadata>(
  localRecords: T[],
  remoteRecords: T[]
): T[] {
  const merged = new Map<string, T>();
  for (const item of localRecords) {
    merged.set(item.id, item);
  }
  for (const remote of remoteRecords) {
    const existing = merged.get(remote.id);
    if (!existing || Date.parse(remote.updated_at) > Date.parse(existing.updated_at)) {
      merged.set(remote.id, remote);
    }
  }
  return Array.from(merged.values());
}

/**
 * Partitions logs into conflict-free per-year, per-device JSONL files:
 * e.g. `2026-desktop.jsonl`, `2026-phone.jsonl`.
 */
export function serializeLogsToJsonlFiles(
  logs: MaintenanceLog[]
): Record<string, string> {
  const buckets = new Map<string, MaintenanceLog[]>();

  for (const log of logs) {
    const year = (log.occurred_at || log.created_at).slice(0, 4) || 'unknown';
    const safeClient = (log.client_id || 'local').replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${year}-${safeClient}.jsonl`;
    const list = buckets.get(fileName) ?? [];
    list.push(log);
    buckets.set(fileName, list);
  }

  const result: Record<string, string> = {};
  for (const [fileName, list] of buckets.entries()) {
    const sorted = [...list].sort((a, b) =>
      a.occurred_at.localeCompare(b.occurred_at)
    );
    result[fileName] = sorted.map((item) => JSON.stringify(item)).join('\n') + '\n';
  }
  return result;
}

export function parseJsonlLogs(content: string): MaintenanceLog[] {
  const logs: MaintenanceLog[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as MaintenanceLog;
      if (parsed && typeof parsed.id === 'string' && typeof parsed.thing_id === 'string') {
        logs.push(parsed);
      }
    } catch {
      // Skip malformed line without crashing entire load
    }
  }
  return logs;
}
