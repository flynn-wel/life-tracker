import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Gauge,
  Sparkles,
} from 'lucide-react';
import type { EvaluatedPrompt, PromptSeverity } from '../domain/types';
import { trackerRepository } from '../TrackerRepository';

interface AlertsViewProps {
  prompts: EvaluatedPrompt[];
  thingCount: number;
  onRefresh: () => Promise<void>;
}

const SEVERITY_STYLES: Record<
  PromptSeverity,
  { badge: string; border: string; label: string }
> = {
  overdue: {
    badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    border: 'border-rose-500/30',
    label: 'Overdue',
  },
  stale: {
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    border: 'border-amber-500/30',
    label: 'Stale Check-In',
  },
  due: {
    badge: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
    border: 'border-indigo-500/30',
    label: 'Due Now',
  },
  watchlist: {
    badge: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
    border: 'border-cyan-500/30',
    label: 'Watchlist',
  },
  upcoming: {
    badge: 'bg-slate-700/60 text-slate-300 border-slate-600',
    border: 'border-slate-800',
    label: 'Upcoming',
  },
};

export function AlertsView({ prompts, thingCount, onRefresh }: AlertsViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [metricInput, setMetricInput] = useState('');
  const [costInput, setCostInput] = useState('');
  const [providerInput, setProviderInput] = useState('');
  const [summaryInput, setSummaryInput] = useState('');

  const handleSeedDemo = async () => {
    await trackerRepository.seedSampleData();
    await onRefresh();
  };

  const handleOpenComplete = (prompt: EvaluatedPrompt) => {
    setCompletingId(prompt.trigger_id);
    setMetricInput(prompt.latest_metric_value ? String(prompt.latest_metric_value) : '');
    setCostInput('');
    setProviderInput('');
    setSummaryInput('');
  };

  const handleSubmitComplete = async (e: React.FormEvent, prompt: EvaluatedPrompt) => {
    e.preventDefault();
    const metricVal = metricInput.trim() ? Number(metricInput) : null;
    const costCents = costInput.trim() ? Math.round(Number(costInput) * 100) : null;

    await trackerRepository.completeTrigger(prompt.trigger_id, {
      metric_value: metricVal !== null && !Number.isNaN(metricVal) ? metricVal : null,
      cost_cents: costCents !== null && !Number.isNaN(costCents) ? costCents : null,
      provider: providerInput.trim() || null,
      summary: summaryInput.trim() || `Completed: ${prompt.what}`,
    });

    setCompletingId(null);
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Bell className="w-5 h-5 text-indigo-400" />
            Due & Alerts
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Only actionable maintenance, stale check-ins, and watchlist alerts appear here.
          </p>
        </div>

        {thingCount === 0 && (
          <button
            type="button"
            onClick={handleSeedDemo}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition"
          >
            <Sparkles className="w-4 h-4" />
            Load Demo Car & Home Data
          </button>
        )}
      </div>

      {prompts.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center">
          <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-white">All caught up</h3>
          <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
            Nothing is overdue, stale, or hitting a watchlist threshold right now.
            {thingCount === 0 && ' Load the demo data above or add your first Thing to start tracking.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {prompts.map((prompt) => {
            const style = SEVERITY_STYLES[prompt.severity];
            const isExpanded = expandedId === prompt.trigger_id;
            const isCompleting = completingId === prompt.trigger_id;

            return (
              <div
                key={prompt.trigger_id}
                className={`rounded-2xl border ${style.border} bg-slate-900/70 p-4 transition`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${style.badge}`}
                      >
                        {style.label}
                      </span>
                      <span className="text-xs text-slate-400 uppercase tracking-wide">
                        {prompt.mode.replace('_', ' ')}
                      </span>
                      <span className="text-xs text-slate-400">• Who: {prompt.who}</span>
                    </div>
                    <h3 className="text-base font-semibold text-white">{prompt.headline}</h3>
                    <p className="text-sm text-slate-300">{prompt.reason}</p>

                    {prompt.linked_usage_summaries && prompt.linked_usage_summaries.length > 0 && (
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {prompt.linked_usage_summaries.map((item) => (
                          <div
                            key={item.trigger_id}
                            className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2 text-xs"
                          >
                            <div className="flex items-center gap-1.5 text-slate-300 font-medium">
                              <Gauge className="w-3.5 h-3.5 text-amber-400" />
                              {item.what}
                            </div>
                            <div className="text-slate-400 mt-0.5">
                              {item.remaining_metric >= 0 ? (
                                <span>
                                  <strong className="text-white">
                                    {item.remaining_metric.toLocaleString()} {item.metric_unit}
                                  </strong>{' '}
                                  left (target {item.target_metric.toLocaleString()})
                                </span>
                              ) : (
                                <span className="text-rose-300">
                                  Overdue by {Math.abs(item.remaining_metric).toLocaleString()}{' '}
                                  {item.metric_unit}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedId(isExpanded ? null : prompt.trigger_id)
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition"
                    >
                      How-To
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenComplete(prompt)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {prompt.mode === 'check_in' ? 'Log Reading' : 'Log Done'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-3 border-t border-slate-800 space-y-2.5 text-sm">
                    {prompt.how_to.steps.length > 0 && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Checklist / Steps
                        </div>
                        <ol className="list-decimal list-inside space-y-1 text-slate-200">
                          {prompt.how_to.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {prompt.how_to.specs && Object.keys(prompt.how_to.specs).length > 0 && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Specs
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {Object.entries(prompt.how_to.specs).map(([k, v]) => (
                            <span
                              key={k}
                              className="text-xs px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300"
                            >
                              <span className="text-slate-500">{k}:</span> {v}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {prompt.how_to.notes && (
                      <p className="text-xs text-slate-400">{prompt.how_to.notes}</p>
                    )}
                  </div>
                )}

                {isCompleting && (
                  <form
                    onSubmit={(e) => handleSubmitComplete(e, prompt)}
                    className="mt-4 pt-3 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                  >
                    <input
                      type="number"
                      step="any"
                      value={metricInput}
                      onChange={(e) => setMetricInput(e.target.value)}
                      placeholder={
                        prompt.mode === 'check_in'
                          ? 'New odometer / metric reading'
                          : 'Odometer / metric (optional)'
                      }
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                    <input
                      type="text"
                      value={summaryInput}
                      onChange={(e) => setSummaryInput(e.target.value)}
                      placeholder="Short note (optional)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={costInput}
                      onChange={(e) => setCostInput(e.target.value)}
                      placeholder="Cost in $ (optional)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                    <input
                      type="text"
                      value={providerInput}
                      onChange={(e) => setProviderInput(e.target.value)}
                      placeholder="Shop / Provider (optional)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                    <div className="sm:col-span-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCompletingId(null)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 text-xs text-slate-300 hover:bg-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                      >
                        Save Log & Update Trigger
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
        <div className="rounded-xl bg-slate-900/50 border border-slate-800 p-3 text-xs">
          <div className="text-slate-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            Overdue
          </div>
          <div className="text-lg font-bold text-white mt-1">
            {prompts.filter((p) => p.severity === 'overdue').length}
          </div>
        </div>
        <div className="rounded-xl bg-slate-900/50 border border-slate-800 p-3 text-xs">
          <div className="text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            Stale Check-Ins
          </div>
          <div className="text-lg font-bold text-white mt-1">
            {prompts.filter((p) => p.severity === 'stale').length}
          </div>
        </div>
        <div className="rounded-xl bg-slate-900/50 border border-slate-800 p-3 text-xs">
          <div className="text-slate-400 flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-cyan-400" />
            Watchlist
          </div>
          <div className="text-lg font-bold text-white mt-1">
            {prompts.filter((p) => p.severity === 'watchlist').length}
          </div>
        </div>
        <div className="rounded-xl bg-slate-900/50 border border-slate-800 p-3 text-xs">
          <div className="text-slate-400 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-indigo-400" />
            Due / Upcoming
          </div>
          <div className="text-lg font-bold text-white mt-1">
            {prompts.filter((p) => p.severity === 'due' || p.severity === 'upcoming').length}
          </div>
        </div>
      </div>
    </div>
  );
}
