import React, { useState } from 'react';
import { CheckSquare, Gauge, X } from 'lucide-react';
import type { TaskPriority } from '../db';
import type { LogType, Thing } from '../domain/types';
import { taskRepository } from '../TaskRepository';
import { trackerRepository } from '../TrackerRepository';

interface QuickAddModalProps {
  open: boolean;
  things: Thing[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function QuickAddModal({ open, things, onClose, onSaved }: QuickAddModalProps) {
  const [mode, setMode] = useState<'log' | 'task'>(things.length > 0 ? 'log' : 'task');

  // Quick Log state
  const [thingId, setThingId] = useState('');
  const [logType, setLogType] = useState<LogType>('odometer');
  const [metricValue, setMetricValue] = useState('');
  const [summary, setSummary] = useState('');
  const [costDollars, setCostDollars] = useState('');

  // Quick Task state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDueDate, setTaskDueDate] = useState('');

  if (!open) return null;

  const selectedThingId = thingId || things[0]?.id || '';

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThingId) return;

    const finalSummary =
      summary.trim() ||
      (logType === 'odometer' && metricValue
        ? `Odometer check-in: ${Number(metricValue).toLocaleString()} miles`
        : `${logType} entry`);

    await trackerRepository.appendLog({
      thing_id: selectedThingId,
      log_type: logType,
      summary: finalSummary,
      metric_name: logType === 'odometer' || metricValue ? 'odometer_miles' : null,
      metric_value: metricValue ? Number(metricValue) : null,
      metric_unit: logType === 'odometer' || metricValue ? 'miles' : null,
      cost_cents: costDollars ? Math.round(Number(costDollars) * 100) : null,
    });

    setMetricValue('');
    setSummary('');
    setCostDollars('');
    await onSaved();
    onClose();
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;

    await taskRepository.createTask({
      title: taskTitle,
      priority: taskPriority,
      due_date: taskDueDate || null,
    });

    setTaskTitle('');
    setTaskDueDate('');
    await onSaved();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('log')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                mode === 'log'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Gauge className="w-3.5 h-3.5" />
              Quick Log
            </button>
            <button
              type="button"
              onClick={() => setMode('task')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                mode === 'task'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              Quick Task
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'log' ? (
          things.length === 0 ? (
            <p className="text-sm text-slate-400 py-4 text-center">
              Add a Thing (or load demo data) first to log readings.
            </p>
          ) : (
            <form onSubmit={handleSaveLog} className="space-y-3">
              <select
                value={selectedThingId}
                onChange={(e) => setThingId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              >
                {things.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={logType}
                  onChange={(e) => setLogType(e.target.value as LogType)}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white capitalize"
                >
                  <option value="odometer">Odometer</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="inspection">Inspection</option>
                  <option value="cleaning">Cleaning</option>
                  <option value="repair">Repair</option>
                  <option value="note">Note</option>
                </select>
                <input
                  type="number"
                  step="any"
                  value={metricValue}
                  onChange={(e) => setMetricValue(e.target.value)}
                  placeholder="Miles / Reading"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
                />
              </div>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Note (optional for odometer)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              />
              <input
                type="number"
                step="0.01"
                value={costDollars}
                onChange={(e) => setCostDollars(e.target.value)}
                placeholder="Cost in $ (optional)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              />
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white transition"
              >
                Save Log
              </button>
            </form>
          )
        ) : (
          <form onSubmit={handleSaveTask} className="space-y-3">
            <input
              type="text"
              required
              autoFocus
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="What needs to get done?"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={taskPriority}
                onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              >
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
              </select>
              <input
                type="date"
                value={taskDueDate}
                onChange={(e) => setTaskDueDate(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white transition"
            >
              Add Task
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
