import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  FolderPlus,
  Plus,
  Search,
  Tag as TagIcon,
  Trash2,
} from 'lucide-react';
import type { Project, Tag, Task, TaskPriority } from '../db';
import { taskRepository, type TaskFilter } from '../TaskRepository';

export function TasksView() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);

  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>(undefined);
  const [selectedTagId, setSelectedTagId] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');

  const [newTitle, setNewTitle] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newProjectId, setNewProjectId] = useState<string>('');
  const [newDueDate, setNewDueDate] = useState<string>('');
  const [newProjectName, setNewProjectName] = useState('');
  const [newTagName, setNewTagName] = useState('');

  const loadData = useCallback(async () => {
    const filter: TaskFilter = {
      status: statusFilter,
      priority: priorityFilter,
      project_id: selectedProjectId,
      tag_id: selectedTagId,
      search: searchQuery,
    };

    const [filteredTasks, allProjects, allTags] = await Promise.all([
      taskRepository.filterTasks(filter),
      taskRepository.getAllProjects(),
      taskRepository.getAllTags(),
    ]);

    setTasks(filteredTasks);
    setProjects(allProjects);
    setTags(allTags);
  }, [statusFilter, priorityFilter, selectedProjectId, selectedTagId, searchQuery]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await taskRepository.createTask({
      title: newTitle,
      priority: newPriority,
      project_id: newProjectId || null,
      due_date: newDueDate || null,
      tag_ids: selectedTagId ? [selectedTagId] : [],
    });
    setNewTitle('');
    setNewDueDate('');
    await loadData();
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    await taskRepository.createProject({ name: newProjectName });
    setNewProjectName('');
    await loadData();
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    await taskRepository.createTag({ name: newTagName });
    setNewTagName('');
    await loadData();
  };

  const projectMap = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white">Tasks & Projects</h2>
        <p className="text-sm text-slate-400 mt-0.5">
          General to-dos, home projects, and tags synced alongside your maintenance tracker.
        </p>
      </div>

      {/* Projects & Tags quick bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-3 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Projects
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedProjectId(undefined)}
              className={`px-2.5 py-1 rounded-lg text-xs ${
                selectedProjectId === undefined
                  ? 'bg-indigo-600/20 text-indigo-300 font-medium'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              All
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedProjectId(p.id)}
                className={`px-2.5 py-1 rounded-lg text-xs ${
                  selectedProjectId === p.id
                    ? 'bg-indigo-600/20 text-indigo-300 font-medium'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
          <form onSubmit={handleCreateProject} className="flex gap-1.5">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="New project..."
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <button
              type="submit"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-3 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Tags
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() =>
                  setSelectedTagId(selectedTagId === tag.id ? undefined : tag.id)
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs ${
                  selectedTagId === tag.id
                    ? 'bg-indigo-600/20 text-indigo-300'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                <TagIcon className="w-3 h-3" />
                {tag.name}
              </button>
            ))}
          </div>
          <form onSubmit={handleCreateTag} className="flex gap-1.5">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="New tag..."
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <button
              type="submit"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* Add Task form */}
      <form
        onSubmit={handleCreateTask}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-2"
      >
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add a task..."
          className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
        />
        <select
          value={newProjectId}
          onChange={(e) => setNewProjectId(e.target.value)}
          className="bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
        >
          <option value="">No Project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <div className="flex gap-1.5">
          <select
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white"
          >
            <option value="low">Low</option>
            <option value="medium">Med</option>
            <option value="high">High</option>
          </select>
          <button
            type="submit"
            className="flex-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            Add
          </button>
        </div>
      </form>

      {/* Search & filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tasks..."
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'completed')}
          className="bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="all">All Status</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
          className="bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="all">All Priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      {/* Task list */}
      <div className="space-y-2">
        {tasks.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-center text-sm text-slate-400">
            No matching tasks.
          </div>
        ) : (
          tasks.map((task) => (
            <div
              key={task.id}
              className="rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={async () => {
                  await taskRepository.toggleTaskCompletion(task.id);
                  await loadData();
                }}
                className="flex items-center gap-3 text-left flex-1 min-w-0"
              >
                {task.completed ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                ) : (
                  <Circle className="w-5 h-5 text-slate-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div
                    className={`text-sm truncate ${
                      task.completed ? 'line-through text-slate-500' : 'text-white'
                    }`}
                  >
                    {task.title}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="capitalize">{task.priority}</span>
                    {task.project_id && projectMap.get(task.project_id) && (
                      <span>• {projectMap.get(task.project_id)}</span>
                    )}
                    {task.due_date && <span>• Due {task.due_date}</span>}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await taskRepository.softDeleteTask(task.id);
                  await loadData();
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
