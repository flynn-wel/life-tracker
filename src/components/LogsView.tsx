import React, { useState } from 'react';
import { History, Plus, Trash2 } from 'lucide-react';
import type { LogType, MaintenanceLog, Thing } from '../domain/types';
import { trackerRepository } from '../TrackerRepository';

interface LogsViewProps {
  things: Thing[];
  logs: MaintenanceLog[];
  onRefresh: () => Promise<void>;
}

const LOG_TYPES: LogType[] = [
  'odometer',
  'maintenance',
  'inspection',
  'cleaning',
  'repair',
  'purchase',
  'note',
];

export function LogsView({ things, logs, onRefresh }: LogsViewProps) {
  const [filterThingId, setFilterThingId] = useState('');
  const [thingId, setThingId] = useState('');
  const [logType, setLogType] = useState<LogType>('odometer');
  const [summary, setSummary] = useState('');
  const [metricValue, setMetricValue] = useState('');
  const [costDollars, setCostDollars] = useState('');
  const [provider, setProvider] = useState('');

  const thingNameMap = new Map(things.map((t) => [t.id, t.name]));

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedThing = thingId || things[0]?.id;
    if (!selectedThing || !summary.trim()) return;

    await trackerRepository.appendLog({
      thing_id: selectedThing,
      log_type: logType,
      summary,
      metric_name: logType === 'odometer' || metricValue ? 'odometer_miles' : null,
      metric_value: metricValue ? Number(metricValue) : null,
      metric_unit: logType === 'odometer' || metricValue ? 'miles' : null,
      cost_cents: costDollars ? Math.round(Number(costDollars) * 100) : null,
      provider: provider || null,
    });

    setSummary('');
    setMetricValue('');
    setCostDollars('');
    setProvider('');
    await onRefresh();
  };

  const handleVoidLog = async (log: MaintenanceLog) => {
    if (!window.confirm(`Soft-void log "${log.summary}"?`)) return;
    await trackerRepository.softDeleteLog(log.id);
    await onRefresh();
  };

  const filtered = filterThingId
    ? logs.filter((l) => l.thing_id === filterThingId)
    : logs;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <History className="w-5 h-5 text-indigo-400" />
            Append-Only Logs
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Odometer readings, oil changes, tire rotations, service costs, and condition notes.
          </p>
        </div>

        <select
          value={filterThingId}
          onChange={(e) => setFilterThingId(e.target.value)}
          className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200"
        >
          <option value="">All Things</option>
          {things.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      {things.length > 0 && (
        <form
          onSubmit={handleAddLog}
          className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5"
        >
          <select
            value={thingId || things[0]?.id || ''}
            onChange={(e) => setThingId(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
          >
            {things.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            value={logType}
            onChange={(e) => setLogType(e.target.value as LogType)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white capitalize"
          >
            {LOG_TYPES.map((lt) => (
              <option key={lt} value={lt}>
                {lt}
              </option>
            ))}
          </select>
          <input
            type="number"
            step="any"
            value={metricValue}
            onChange={(e) => setMetricValue(e.target.value)}
            placeholder="Odometer / miles (optional)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
          />
          <input
            type="text"
            required
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Summary (e.g. Odometer check-in, Oil changed)"
            className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
          />
          <div className="flex gap-2">
            <input
              type="number"
              step="0.01"
              value={costDollars}
              onChange={(e) => setCostDollars(e.target.value)}
              placeholder="$ Cost"
              className="w-24 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
            />
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white"
            >
              <Plus className="w-4 h-4" />
              Log
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          No logs recorded yet.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((log) => (
            <div
              key={log.id}
              className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 flex items-start justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-indigo-300">
                    {thingNameMap.get(log.thing_id) ?? 'Unknown Thing'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 capitalize">
                    {log.log_type}
                  </span>
                  <span className="text-slate-500">
                    {new Date(log.occurred_at).toLocaleDateString()}
                  </span>
                  <span className="text-slate-600">• {log.client_id}</span>
                </div>
                <div className="text-sm text-white">{log.summary}</div>
                <div className="flex flex-wrap gap-3 text-xs text-slate-400">
                  {log.metric_value !== null && (
                    <span>
                      Reading:{' '}
                      <strong className="text-slate-200">
                        {log.metric_value.toLocaleString()} {log.metric_unit ?? ''}
                      </strong>
                    </span>
                  )}
                  {log.cost_cents !== null && (
                    <span>Cost: ${(log.cost_cents / 100).toFixed(2)}</span>
                  )}
                  {log.provider && <span>Shop: {log.provider}</span>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleVoidLog(log)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800"
                title="Soft-void log"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
