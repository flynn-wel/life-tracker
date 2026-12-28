import type { EvaluatedPrompt } from './types.ts';

export interface WidgetSummaryItem {
  trigger_id: string;
  thing_name: string;
  headline: string;
  severity: EvaluatedPrompt['severity'];
  reason: string;
  who: string;
  due_at: string | null;
}

export interface WidgetSummary {
  version: number;
  updated_at: string;
  total_count: number;
  urgent_count: number;
  status_line: string;
  top_items: WidgetSummaryItem[];
}

/**
 * Builds a tiny, fast-to-parse JSON payload for phone home-screen widgets
 * (iOS Scriptable / Shortcuts, Android KWGT, or future Capacitor widgets).
 */
export function buildWidgetSummary(
  prompts: EvaluatedPrompt[],
  updatedAt = new Date().toISOString()
): WidgetSummary {
  const urgentCount = prompts.filter(
    (p) => p.severity === 'overdue' || p.severity === 'stale' || p.severity === 'due'
  ).length;

  const topItems: WidgetSummaryItem[] = prompts.slice(0, 5).map((p) => ({
    trigger_id: p.trigger_id,
    thing_name: p.thing_name,
    headline: p.headline,
    severity: p.severity,
    reason: p.reason,
    who: p.who,
    due_at: p.due_at ?? null,
  }));

  const statusLine =
    prompts.length === 0
      ? 'All caught up'
      : urgentCount > 0
        ? `${urgentCount} due now • ${prompts[0].headline}`
        : `${prompts.length} upcoming/watchlist • ${prompts[0].headline}`;

  return {
    version: 1,
    updated_at: updatedAt,
    total_count: prompts.length,
    urgent_count: urgentCount,
    status_line: statusLine,
    top_items: topItems,
  };
}
