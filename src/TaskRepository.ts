import {
  db as defaultDb,
  type LocalTasksDB,
  type Project,
  type SyncMetadata,
  type SyncStatus,
  type Tag,
  type Task,
  type TaskPriority,
} from './db';

export interface CreateTaskInput {
  title: string;
  description?: string;
  completed?: boolean;
  priority?: TaskPriority;
  due_date?: string | null;
  project_id?: string | null;
  tag_ids?: string[];
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  completed?: boolean;
  priority?: TaskPriority;
  due_date?: string | null;
  project_id?: string | null;
  tag_ids?: string[];
}

export interface TaskFilter {
  status?: 'all' | 'active' | 'completed';
  completed?: boolean;
  priority?: TaskPriority | 'all';
  project_id?: string | null;
  tag_id?: string;
  tag_ids?: string[];
  search?: string;
  due_before?: string;
  due_after?: string;
  sync_status?: SyncStatus;
  include_deleted?: boolean;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  color?: string;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  color?: string;
}

export interface CreateTagInput {
  name: string;
  color?: string;
}

export interface UpdateTagInput {
  name?: string;
  color?: string;
}

export interface BackupPayload {
  version: number;
  exported_at: string;
  data: {
    tasks: Task[];
    projects: Project[];
    tags: Tag[];
  };
}

export interface ImportBackupOptions {
  /**
   * When true (default), merges imported records with existing records.
   * When false, clears local tables before importing the backup.
   */
  merge?: boolean;
  /**
   * When true, forces imported records to have `sync_status: 'pending'`.
   * When false (default), preserves the `sync_status` from the backup payload.
   */
  markPending?: boolean;
}

export interface ImportBackupResult {
  tasks: number;
  projects: number;
  tags: number;
}

/**
 * Generates an ISO 8601 UTC timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 * Guarantees monotonic progression when mutating a record within the same millisecond.
 */
function generateIsoTimestamp(previousIso?: string): string {
  const now = Date.now();
  if (previousIso) {
    const prevMs = Date.parse(previousIso);
    if (!Number.isNaN(prevMs) && now <= prevMs) {
      return new Date(prevMs + 1).toISOString();
    }
  }
  return new Date(now).toISOString();
}

/**
 * Creates standard SyncMetadata for a brand-new client entity.
 */
function createSyncMetadata(): SyncMetadata {
  return {
    id: crypto.randomUUID(),
    updated_at: generateIsoTimestamp(),
    is_deleted: false,
    sync_status: 'pending',
  };
}

function isValidSyncMetadata(record: unknown): record is SyncMetadata {
  if (!record || typeof record !== 'object') return false;
  const r = record as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.updated_at === 'string' &&
    !Number.isNaN(Date.parse(r.updated_at)) &&
    typeof r.is_deleted === 'boolean' &&
    (r.sync_status === 'pending' || r.sync_status === 'synced')
  );
}

/**
 * Centralized repository for all local task, project, and tag persistence.
 * Enforces AGENTS.md rules:
 * 1. Single gateway to IndexedDB (UI never accesses Dexie directly).
 * 2. Client-generated UUIDs via `crypto.randomUUID()`.
 * 3. Soft deletes only (`is_deleted: true`, updated `updated_at`, `sync_status: 'pending'`).
 * 4. Complete SyncMetadata on every record and mutation.
 */
export class TaskRepository {
  private readonly db: LocalTasksDB;

  constructor(database: LocalTasksDB = defaultDb) {
    this.db = database;
  }

  // ---------------------------------------------------------------------------
  // Task Operations
  // ---------------------------------------------------------------------------

  /**
   * Creates a new task with a client-generated UUID and initial sync metadata.
   */
  async createTask(input: CreateTaskInput): Promise<Task> {
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle) {
      throw new Error('Task title cannot be empty');
    }

    const meta = createSyncMetadata();
    const completed = Boolean(input.completed);

    const task: Task = {
      ...meta,
      title: trimmedTitle,
      description: input.description?.trim() ?? '',
      completed,
      completed_at: completed ? meta.updated_at : null,
      priority: input.priority ?? 'medium',
      due_date: input.due_date ?? null,
      project_id: input.project_id ?? null,
      tag_ids: Array.isArray(input.tag_ids) ? [...input.tag_ids] : [],
      created_at: meta.updated_at,
    };

    await this.db.tasks.add(task);
    return task;
  }

  /**
   * Retrieves a single task by ID. Excludes soft-deleted tasks unless `includeDeleted` is true.
   */
  async getTaskById(id: string, includeDeleted = false): Promise<Task | undefined> {
    const task = await this.db.tasks.get(id);
    if (!task) return undefined;
    if (task.is_deleted && !includeDeleted) return undefined;
    return task;
  }

  /**
   * Retrieves all non-deleted tasks (or all tasks including soft-deleted when `includeDeleted` is true).
   */
  async getAllTasks(includeDeleted = false): Promise<Task[]> {
    const all = await this.db.tasks.toArray();
    const filtered = includeDeleted ? all : all.filter((t) => !t.is_deleted);
    return filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  /**
   * Edits an existing task, updating `updated_at` and resetting `sync_status` to `'pending'`.
   */
  async editTask(id: string, updates: UpdateTaskInput): Promise<Task> {
    const existing = await this.db.tasks.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Task with id "${id}" not found`);
    }

    const nextUpdatedAt = generateIsoTimestamp(existing.updated_at);
    const completed =
      updates.completed !== undefined ? updates.completed : existing.completed;

    let completedAt = existing.completed_at;
    if (updates.completed !== undefined && updates.completed !== existing.completed) {
      completedAt = updates.completed ? nextUpdatedAt : null;
    }

    const updatedTask: Task = {
      ...existing,
      title:
        updates.title !== undefined ? updates.title.trim() : existing.title,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existing.description,
      completed,
      completed_at: completedAt,
      priority: updates.priority ?? existing.priority,
      due_date:
        updates.due_date !== undefined ? updates.due_date : existing.due_date,
      project_id:
        updates.project_id !== undefined
          ? updates.project_id
          : existing.project_id,
      tag_ids:
        updates.tag_ids !== undefined
          ? [...updates.tag_ids]
          : existing.tag_ids,
      // Strict Sync Metadata enforcement
      id: existing.id,
      updated_at: nextUpdatedAt,
      is_deleted: existing.is_deleted,
      sync_status: 'pending',
    };

    if (!updatedTask.title) {
      throw new Error('Task title cannot be empty');
    }

    await this.db.tasks.put(updatedTask);
    return updatedTask;
  }

  /**
   * Alias for `editTask`.
   */
  async updateTask(id: string, updates: UpdateTaskInput): Promise<Task> {
    return this.editTask(id, updates);
  }

  /**
   * Marks a task as completed (or uncompleted when `completed = false`),
   * updating `updated_at` and setting `sync_status` to `'pending'`.
   */
  async completeTask(id: string, completed = true): Promise<Task> {
    return this.editTask(id, { completed });
  }

  /**
   * Toggles the completion state of a task.
   */
  async toggleTaskCompletion(id: string): Promise<Task> {
    const existing = await this.db.tasks.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Task with id "${id}" not found`);
    }
    return this.completeTask(id, !existing.completed);
  }

  /**
   * Soft-deletes a task by setting `is_deleted: true`, updating `updated_at`,
   * and setting `sync_status: 'pending'`. Never permanently deletes from IndexedDB.
   */
  async softDeleteTask(id: string): Promise<Task> {
    const existing = await this.db.tasks.get(id);
    if (!existing) {
      throw new Error(`Task with id "${id}" not found`);
    }

    const updatedTask: Task = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
    };

    await this.db.tasks.put(updatedTask);
    return updatedTask;
  }

  /**
   * Alias for `softDeleteTask` (adheres to Soft Deletes Only rule).
   */
  async deleteTask(id: string): Promise<Task> {
    return this.softDeleteTask(id);
  }

  /**
   * Filters tasks by completion status, priority, project, tags, date range, search query,
   * and sync status. Excludes soft-deleted tasks by default unless `include_deleted: true`.
   */
  async filterTasks(filter: TaskFilter = {}): Promise<Task[]> {
    const allTasks = await this.db.tasks.toArray();

    return allTasks
      .filter((task) => {
        if (!filter.include_deleted && task.is_deleted) {
          return false;
        }

        if (filter.completed !== undefined && task.completed !== filter.completed) {
          return false;
        }

        if (filter.status === 'active' && task.completed) {
          return false;
        }
        if (filter.status === 'completed' && !task.completed) {
          return false;
        }

        if (
          filter.priority &&
          filter.priority !== 'all' &&
          task.priority !== filter.priority
        ) {
          return false;
        }

        if (
          filter.project_id !== undefined &&
          task.project_id !== filter.project_id
        ) {
          return false;
        }

        if (filter.tag_id && !task.tag_ids.includes(filter.tag_id)) {
          return false;
        }

        if (
          filter.tag_ids &&
          filter.tag_ids.length > 0 &&
          !filter.tag_ids.every((tagId) => task.tag_ids.includes(tagId))
        ) {
          return false;
        }

        if (filter.sync_status && task.sync_status !== filter.sync_status) {
          return false;
        }

        if (filter.due_before && (!task.due_date || task.due_date > filter.due_before)) {
          return false;
        }

        if (filter.due_after && (!task.due_date || task.due_date < filter.due_after)) {
          return false;
        }

        if (filter.search && filter.search.trim() !== '') {
          const query = filter.search.trim().toLowerCase();
          const inTitle = task.title.toLowerCase().includes(query);
          const inDesc = task.description.toLowerCase().includes(query);
          if (!inTitle && !inDesc) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  // ---------------------------------------------------------------------------
  // Project Operations
  // ---------------------------------------------------------------------------

  async createProject(input: CreateProjectInput): Promise<Project> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('Project name cannot be empty');
    }

    const meta = createSyncMetadata();
    const project: Project = {
      ...meta,
      name: trimmedName,
      description: input.description?.trim() ?? '',
      color: input.color ?? '#6366f1',
      created_at: meta.updated_at,
    };

    await this.db.projects.add(project);
    return project;
  }

  async getAllProjects(includeDeleted = false): Promise<Project[]> {
    const all = await this.db.projects.toArray();
    const filtered = includeDeleted ? all : all.filter((p) => !p.is_deleted);
    return filtered.sort((a, b) => a.name.localeCompare(b.name));
  }

  async updateProject(id: string, updates: UpdateProjectInput): Promise<Project> {
    const existing = await this.db.projects.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Project with id "${id}" not found`);
    }

    const updated: Project = {
      ...existing,
      name: updates.name !== undefined ? updates.name.trim() : existing.name,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existing.description,
      color: updates.color ?? existing.color,
      id: existing.id,
      updated_at: generateIsoTimestamp(existing.updated_at),
      is_deleted: existing.is_deleted,
      sync_status: 'pending',
    };

    if (!updated.name) {
      throw new Error('Project name cannot be empty');
    }

    await this.db.projects.put(updated);
    return updated;
  }

  async softDeleteProject(id: string): Promise<Project> {
    const existing = await this.db.projects.get(id);
    if (!existing) {
      throw new Error(`Project with id "${id}" not found`);
    }

    const updated: Project = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
    };

    await this.db.projects.put(updated);
    return updated;
  }

  async deleteProject(id: string): Promise<Project> {
    return this.softDeleteProject(id);
  }

  // ---------------------------------------------------------------------------
  // Tag Operations
  // ---------------------------------------------------------------------------

  async createTag(input: CreateTagInput): Promise<Tag> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('Tag name cannot be empty');
    }

    const meta = createSyncMetadata();
    const tag: Tag = {
      ...meta,
      name: trimmedName,
      color: input.color ?? '#10b981',
      created_at: meta.updated_at,
    };

    await this.db.tags.add(tag);
    return tag;
  }

  async getAllTags(includeDeleted = false): Promise<Tag[]> {
    const all = await this.db.tags.toArray();
    const filtered = includeDeleted ? all : all.filter((t) => !t.is_deleted);
    return filtered.sort((a, b) => a.name.localeCompare(b.name));
  }

  async updateTag(id: string, updates: UpdateTagInput): Promise<Tag> {
    const existing = await this.db.tags.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Tag with id "${id}" not found`);
    }

    const updated: Tag = {
      ...existing,
      name: updates.name !== undefined ? updates.name.trim() : existing.name,
      color: updates.color ?? existing.color,
      id: existing.id,
      updated_at: generateIsoTimestamp(existing.updated_at),
      is_deleted: existing.is_deleted,
      sync_status: 'pending',
    };

    if (!updated.name) {
      throw new Error('Tag name cannot be empty');
    }

    await this.db.tags.put(updated);
    return updated;
  }

  async softDeleteTag(id: string): Promise<Tag> {
    const existing = await this.db.tags.get(id);
    if (!existing) {
      throw new Error(`Tag with id "${id}" not found`);
    }

    const updated: Tag = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
    };

    await this.db.tags.put(updated);
    return updated;
  }

  async deleteTag(id: string): Promise<Tag> {
    return this.softDeleteTag(id);
  }

  // ---------------------------------------------------------------------------
  // Sync Status Management (Phase 3 LAN Sync Compatibility)
  // ---------------------------------------------------------------------------

  /**
   * Marks a task (or list of record IDs in a table) as `'synced'`.
   * Any subsequent local edit, completion, or soft-delete will reset `sync_status` to `'pending'`.
   */
  async markTaskSynced(id: string): Promise<Task> {
    const existing = await this.db.tasks.get(id);
    if (!existing) {
      throw new Error(`Task with id "${id}" not found`);
    }
    const syncedTask: Task = {
      ...existing,
      sync_status: 'synced',
    };
    await this.db.tasks.put(syncedTask);
    return syncedTask;
  }

  async getPendingSyncRecords(): Promise<{
    tasks: Task[];
    projects: Project[];
    tags: Tag[];
  }> {
    const [tasks, projects, tags] = await Promise.all([
      this.db.tasks.where('sync_status').equals('pending').toArray(),
      this.db.projects.where('sync_status').equals('pending').toArray(),
      this.db.tags.where('sync_status').equals('pending').toArray(),
    ]);
    return { tasks, projects, tags };
  }

  // ---------------------------------------------------------------------------
  // JSON Export / Import Backup Utility
  // ---------------------------------------------------------------------------

  /**
   * Exports the full local database (including soft-deleted tombstones) to a JSON string.
   */
  async exportBackup(): Promise<string> {
    const [tasks, projects, tags] = await Promise.all([
      this.db.tasks.toArray(),
      this.db.projects.toArray(),
      this.db.tags.toArray(),
    ]);

    const payload: BackupPayload = {
      version: 1,
      exported_at: generateIsoTimestamp(),
      data: {
        tasks,
        projects,
        tags,
      },
    };

    return JSON.stringify(payload, null, 2);
  }

  /**
   * Alias for `exportBackup`.
   */
  async exportToJson(): Promise<string> {
    return this.exportBackup();
  }

  /**
   * Imports tasks, projects, and tags from a JSON string or `BackupPayload` object.
   * Validates that every record strictly adheres to the SyncMetadata schema.
   */
  async importBackup(
    jsonOrPayload: string | BackupPayload,
    options: ImportBackupOptions = {}
  ): Promise<ImportBackupResult> {
    const { merge = true, markPending = false } = options;

    let parsed: BackupPayload;
    if (typeof jsonOrPayload === 'string') {
      try {
        parsed = JSON.parse(jsonOrPayload) as BackupPayload;
      } catch {
        throw new Error('Invalid backup JSON format');
      }
    } else {
      parsed = jsonOrPayload;
    }

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.data ||
      !Array.isArray(parsed.data.tasks) ||
      !Array.isArray(parsed.data.projects) ||
      !Array.isArray(parsed.data.tags)
    ) {
      throw new Error('Invalid backup payload structure');
    }

    const { tasks, projects, tags } = parsed.data;

    for (const task of tasks) {
      if (!isValidSyncMetadata(task) || typeof task.title !== 'string') {
        throw new Error(`Invalid task record in backup (id: ${String((task as unknown as Record<string, unknown>)?.id)})`);
      }
    }
    for (const project of projects) {
      if (!isValidSyncMetadata(project) || typeof project.name !== 'string') {
        throw new Error(`Invalid project record in backup (id: ${String((project as unknown as Record<string, unknown>)?.id)})`);
      }
    }
    for (const tag of tags) {
      if (!isValidSyncMetadata(tag) || typeof tag.name !== 'string') {
        throw new Error(`Invalid tag record in backup (id: ${String((tag as unknown as Record<string, unknown>)?.id)})`);
      }
    }

    const normalizeSync = <T extends SyncMetadata>(records: T[]): T[] =>
      records.map((r) => ({
        ...r,
        sync_status: markPending ? 'pending' : r.sync_status,
      }));

    const normalizedTasks = normalizeSync(tasks);
    const normalizedProjects = normalizeSync(projects);
    const normalizedTags = normalizeSync(tags);

    await this.db.transaction(
      'rw',
      this.db.tasks,
      this.db.projects,
      this.db.tags,
      async () => {
        if (!merge) {
          await Promise.all([
            this.db.tasks.clear(),
            this.db.projects.clear(),
            this.db.tags.clear(),
          ]);
          await Promise.all([
            this.db.tasks.bulkPut(normalizedTasks),
            this.db.projects.bulkPut(normalizedProjects),
            this.db.tags.bulkPut(normalizedTags),
          ]);
        } else {
          // Last-Write-Wins (LWW) merge based on ISO 8601 `updated_at` timestamp
          for (const task of normalizedTasks) {
            const existing = await this.db.tasks.get(task.id);
            if (!existing || task.updated_at >= existing.updated_at) {
              await this.db.tasks.put(task);
            }
          }
          for (const project of normalizedProjects) {
            const existing = await this.db.projects.get(project.id);
            if (!existing || project.updated_at >= existing.updated_at) {
              await this.db.projects.put(project);
            }
          }
          for (const tag of normalizedTags) {
            const existing = await this.db.tags.get(tag.id);
            if (!existing || tag.updated_at >= existing.updated_at) {
              await this.db.tags.put(tag);
            }
          }
        }
      }
    );

    return {
      tasks: normalizedTasks.length,
      projects: normalizedProjects.length,
      tags: normalizedTags.length,
    };
  }

  /**
   * Alias for `importBackup`.
   */
  async importFromJson(
    json: string,
    options?: ImportBackupOptions
  ): Promise<ImportBackupResult> {
    return this.importBackup(json, options);
  }
}

export const taskRepository = new TaskRepository();
