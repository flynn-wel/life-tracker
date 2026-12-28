import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalTasksDB } from './db';
import { TaskRepository } from './TaskRepository';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_8601_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('TaskRepository', () => {
  let testDb: LocalTasksDB;
  let repo: TaskRepository;

  beforeEach(() => {
    testDb = new LocalTasksDB(`TestLocalTasksDB_${crypto.randomUUID()}`);
    repo = new TaskRepository(testDb);
  });

  afterEach(async () => {
    await testDb.delete();
    vi.restoreAllMocks();
  });

  describe('UUID Generation & Initial Sync Metadata', () => {
    it('generates client-side UUIDs via crypto.randomUUID() for tasks, projects, and tags', async () => {
      const uuidSpy = vi.spyOn(crypto, 'randomUUID');

      const project = await repo.createProject({ name: 'Home Renovation' });
      const tag = await repo.createTag({ name: 'urgent' });
      const task = await repo.createTask({
        title: 'Paint living room',
        project_id: project.id,
        tag_ids: [tag.id],
      });

      expect(uuidSpy).toHaveBeenCalledTimes(3);

      for (const entity of [project, tag, task]) {
        expect(typeof entity.id).toBe('string');
        expect(entity.id).toMatch(UUID_V4_REGEX);
        expect(Number.isInteger(Number(entity.id))).toBe(false);
        expect(entity.updated_at).toMatch(ISO_8601_UTC_REGEX);
        expect(entity.is_deleted).toBe(false);
        expect(entity.sync_status).toBe('pending');
      }
    });
  });

  describe('Soft Deletes Only', () => {
    it('never permanently deletes a task from IndexedDB and sets is_deleted=true, updated_at, and sync_status=pending', async () => {
      const created = await repo.createTask({ title: 'Buy groceries' });
      await repo.markTaskSynced(created.id);

      const syncedRecord = await testDb.tasks.get(created.id);
      expect(syncedRecord?.sync_status).toBe('synced');

      const deleted = await repo.softDeleteTask(created.id);

      expect(deleted.id).toBe(created.id);
      expect(deleted.is_deleted).toBe(true);
      expect(deleted.sync_status).toBe('pending');
      expect(deleted.updated_at).toMatch(ISO_8601_UTC_REGEX);
      expect(deleted.updated_at > created.updated_at).toBe(true);

      // Verify record still physically exists in IndexedDB (tombstone preserved for Phase 3 sync)
      const rawInDb = await testDb.tasks.get(created.id);
      expect(rawInDb).toBeDefined();
      expect(rawInDb?.is_deleted).toBe(true);
      expect(rawInDb?.sync_status).toBe('pending');

      // Verify standard repository reads hide soft-deleted records by default
      expect(await repo.getTaskById(created.id)).toBeUndefined();
      expect(await repo.getTaskById(created.id, true)).toBeDefined();
      expect(await repo.getAllTasks()).toHaveLength(0);
      expect(await repo.getAllTasks(true)).toHaveLength(1);
    });

    it('soft-deletes projects and tags without removing them from IndexedDB', async () => {
      const project = await repo.createProject({ name: 'Work' });
      const tag = await repo.createTag({ name: 'backend' });

      await repo.deleteProject(project.id);
      await repo.deleteTag(tag.id);

      const rawProject = await testDb.projects.get(project.id);
      const rawTag = await testDb.tags.get(tag.id);

      expect(rawProject?.is_deleted).toBe(true);
      expect(rawProject?.sync_status).toBe('pending');
      expect(rawTag?.is_deleted).toBe(true);
      expect(rawTag?.sync_status).toBe('pending');

      expect(await repo.getAllProjects()).toHaveLength(0);
      expect(await repo.getAllTags()).toHaveLength(0);
    });
  });

  describe('sync_status & updated_at Mutations', () => {
    it('resets sync_status to pending and advances updated_at when editing a synced task', async () => {
      const task = await repo.createTask({
        title: 'Initial title',
        priority: 'low',
      });

      await repo.markTaskSynced(task.id);
      const afterSync = await repo.getTaskById(task.id);
      expect(afterSync?.sync_status).toBe('synced');

      const edited = await repo.editTask(task.id, {
        title: 'Updated title',
        priority: 'high',
        description: 'Added details',
      });

      expect(edited.title).toBe('Updated title');
      expect(edited.priority).toBe('high');
      expect(edited.description).toBe('Added details');
      expect(edited.sync_status).toBe('pending');
      expect(edited.updated_at > task.updated_at).toBe(true);
    });

    it('resets sync_status to pending and updates completed_at when completing or toggling a task', async () => {
      const task = await repo.createTask({ title: 'Write unit tests' });
      await repo.markTaskSynced(task.id);

      const completed = await repo.completeTask(task.id, true);
      expect(completed.completed).toBe(true);
      expect(completed.completed_at).toMatch(ISO_8601_UTC_REGEX);
      expect(completed.sync_status).toBe('pending');
      expect(completed.updated_at > task.updated_at).toBe(true);

      await repo.markTaskSynced(task.id);
      const uncompleted = await repo.toggleTaskCompletion(task.id);
      expect(uncompleted.completed).toBe(false);
      expect(uncompleted.completed_at).toBeNull();
      expect(uncompleted.sync_status).toBe('pending');
      expect(uncompleted.updated_at > completed.updated_at).toBe(true);
    });
  });

  describe('Task Filtering', () => {
    it('filters tasks by status, priority, project, tags, and search text while excluding soft-deleted tasks', async () => {
      const projectA = await repo.createProject({ name: 'Alpha' });
      const projectB = await repo.createProject({ name: 'Beta' });
      const tagUrgent = await repo.createTag({ name: 'urgent' });
      const tagDocs = await repo.createTag({ name: 'docs' });

      const t1 = await repo.createTask({
        title: 'Deploy API server',
        description: 'Setup production environment',
        priority: 'high',
        project_id: projectA.id,
        tag_ids: [tagUrgent.id],
      });

      const t2 = await repo.createTask({
        title: 'Write API documentation',
        description: 'Document endpoints',
        priority: 'medium',
        project_id: projectA.id,
        tag_ids: [tagDocs.id],
      });

      const t3 = await repo.createTask({
        title: 'Clean up old logs',
        priority: 'low',
        project_id: projectB.id,
      });

      await repo.completeTask(t2.id, true);
      await repo.softDeleteTask(t3.id);

      const activeTasks = await repo.filterTasks({ status: 'active' });
      expect(activeTasks.map((t) => t.id)).toEqual([t1.id]);

      const completedTasks = await repo.filterTasks({ status: 'completed' });
      expect(completedTasks.map((t) => t.id)).toEqual([t2.id]);

      const highPriority = await repo.filterTasks({ priority: 'high' });
      expect(highPriority.map((t) => t.id)).toEqual([t1.id]);

      const projectATasks = await repo.filterTasks({ project_id: projectA.id });
      expect(projectATasks).toHaveLength(2);

      const urgentTasks = await repo.filterTasks({ tag_id: tagUrgent.id });
      expect(urgentTasks.map((t) => t.id)).toEqual([t1.id]);

      const searchResults = await repo.filterTasks({ search: 'endpoints' });
      expect(searchResults.map((t) => t.id)).toEqual([t2.id]);

      const withDeleted = await repo.filterTasks({ include_deleted: true });
      expect(withDeleted).toHaveLength(3);
    });
  });

  describe('JSON Export & Import Backup Utility', () => {
    it('exports all entities (including soft-deleted tombstones) and imports them into another database', async () => {
      const project = await repo.createProject({ name: 'Personal' });
      const tag = await repo.createTag({ name: 'errands' });
      const activeTask = await repo.createTask({
        title: 'Pick up dry cleaning',
        project_id: project.id,
        tag_ids: [tag.id],
      });
      const deletedTask = await repo.createTask({
        title: 'Cancel old subscription',
      });
      await repo.softDeleteTask(deletedTask.id);

      const backupJson = await repo.exportBackup();
      const parsed = JSON.parse(backupJson);

      expect(parsed.version).toBe(1);
      expect(parsed.exported_at).toMatch(ISO_8601_UTC_REGEX);
      expect(parsed.data.tasks).toHaveLength(2);
      expect(parsed.data.projects).toHaveLength(1);
      expect(parsed.data.tags).toHaveLength(1);

      // Import into a brand-new database instance
      const targetDb = new LocalTasksDB(`RestoreTasksDB_${crypto.randomUUID()}`);
      const targetRepo = new TaskRepository(targetDb);

      try {
        const result = await targetRepo.importBackup(backupJson, {
          merge: false,
        });
        expect(result).toEqual({ tasks: 2, projects: 1, tags: 1 });

        const visibleTasks = await targetRepo.getAllTasks();
        expect(visibleTasks).toHaveLength(1);
        expect(visibleTasks[0].id).toBe(activeTask.id);

        const allTasksIncludingDeleted = await targetRepo.getAllTasks(true);
        expect(allTasksIncludingDeleted).toHaveLength(2);
      } finally {
        await targetDb.delete();
      }
    });
  });
});
