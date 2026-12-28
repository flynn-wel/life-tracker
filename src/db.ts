import Dexie, { type EntityTable } from 'dexie';
import type { MaintenanceLog, Thing, Trigger } from './domain/types';

export type SyncStatus = 'pending' | 'synced';

export type TaskPriority = 'low' | 'medium' | 'high';

/**
 * Strict Sync Metadata required on every record in local storage (see AGENTS.md).
 */
export interface SyncMetadata {
  /** Client-generated UUID via crypto.randomUUID() */
  id: string;
  /** ISO 8601 UTC timestamp updated on every create/update/delete mutation */
  updated_at: string;
  /** Soft-delete tombstone flag — records are never permanently removed on user delete */
  is_deleted: boolean;
  /** Sync state for Phase 3 LAN sync compatibility ('pending' on any local mutation) */
  sync_status: SyncStatus;
}

export interface Task extends SyncMetadata {
  title: string;
  description: string;
  completed: boolean;
  completed_at: string | null;
  priority: TaskPriority;
  due_date: string | null;
  project_id: string | null;
  tag_ids: string[];
  created_at: string;
}

export interface Project extends SyncMetadata {
  name: string;
  description: string;
  color: string;
  created_at: string;
}

export interface Tag extends SyncMetadata {
  name: string;
  color: string;
  created_at: string;
}

/**
 * Dexie.js IndexedDB wrapper for Offline-First Local Task Manager.
 * Note: UI components must NEVER import or call `db` directly.
 * All data operations must go through `TaskRepository`.
 */
export class LocalTasksDB extends Dexie {
  tasks!: EntityTable<Task, 'id'>;
  projects!: EntityTable<Project, 'id'>;
  tags!: EntityTable<Tag, 'id'>;
  things!: EntityTable<Thing, 'id'>;
  logs!: EntityTable<MaintenanceLog, 'id'>;
  triggers!: EntityTable<Trigger, 'id'>;

  constructor(name = 'LocalTasksDB') {
    super(name);

    // Primary key is `id` (never `++id` auto-increment) to enforce client-generated UUIDs.
    this.version(1).stores({
      tasks:
        'id, completed, priority, due_date, project_id, *tag_ids, created_at, updated_at, is_deleted, sync_status',
      projects: 'id, name, created_at, updated_at, is_deleted, sync_status',
      tags: 'id, name, created_at, updated_at, is_deleted, sync_status',
    });

    this.version(2).stores({
      tasks:
        'id, completed, priority, due_date, project_id, *tag_ids, created_at, updated_at, is_deleted, sync_status',
      projects: 'id, name, created_at, updated_at, is_deleted, sync_status',
      tags: 'id, name, created_at, updated_at, is_deleted, sync_status',
      things:
        'id, parent_id, project_id, name, category, purchase_date, updated_at, is_deleted, sync_status',
      logs:
        'id, thing_id, trigger_id, log_type, occurred_at, metric_name, updated_at, is_deleted, sync_status',
      triggers:
        'id, thing_id, mode, status, due_at, updated_at, is_deleted, sync_status',
    });
  }
}

export const db = new LocalTasksDB();
