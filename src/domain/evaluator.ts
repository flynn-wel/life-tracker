import type {
  EvaluatedPrompt,
  LinkedUsageSummary,
  MaintenanceLog,
  PromptSeverity,
  Thing,
  TrackerDataset,
  Trigger,
} from './types';

export interface EvaluateOptions {
  asOf?: Date | string;
  upcomingDays?: number;
  upcomingMetricThreshold?: number;
  includeUpcoming?: boolean;
}

const MS_PER_DAY = 86_400_000;

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const targetMonth = result.getUTCMonth() + months;
  result.setUTCMonth(targetMonth);
  return result;
}

function diffDays(later: Date, earlier: Date): number {
  return Math.floor((later.getTime() - earlier.getTime()) / MS_PER_DAY);
}

function monthsBetween(later: Date, earlier: Date): number {
  const ms = later.getTime() - earlier.getTime();
  return ms / (MS_PER_DAY * 30.4375);
}

/**
 * Finds the latest non-deleted log for a given metric on a thing (or its parent thing).
 */
export function getLatestMetricLog(
  logs: MaintenanceLog[],
  thing: Thing,
  metricName: string
): MaintenanceLog | null {
  const candidateThingIds = new Set<string>([thing.id]);
  if (thing.parent_id) {
    candidateThingIds.add(thing.parent_id);
  }

  let latest: MaintenanceLog | null = null;
  for (const log of logs) {
    if (log.is_deleted) continue;
    if (!candidateThingIds.has(log.thing_id)) continue;
    if (log.metric_name !== metricName || log.metric_value === null) continue;
    if (!latest || Date.parse(log.occurred_at) > Date.parse(latest.occurred_at)) {
      latest = log;
    }
  }
  return latest;
}

function computeNextTimeDue(trigger: Trigger, asOf: Date): Date | null {
  if (trigger.due_at && !trigger.last_completed_at && trigger.mode === 'one_time') {
    return toDate(trigger.due_at);
  }

  const anchorIso =
    trigger.reset_anchor === 'from_completion'
      ? trigger.last_completed_at ?? trigger.baseline_at ?? trigger.due_at
      : trigger.baseline_at ?? trigger.last_completed_at ?? trigger.due_at;

  if (!anchorIso) return null;
  let anchor = toDate(anchorIso);

  if (trigger.interval_days === null && trigger.interval_months === null) {
    return trigger.due_at ? toDate(trigger.due_at) : null;
  }

  const stepForward = (d: Date): Date => {
    let next = new Date(d.getTime());
    if (trigger.interval_months) {
      next = addMonths(next, trigger.interval_months);
    }
    if (trigger.interval_days) {
      next = new Date(next.getTime() + trigger.interval_days * MS_PER_DAY);
    }
    return next;
  };

  if (trigger.reset_anchor === 'from_baseline' && trigger.last_completed_at) {
    const completedAt = toDate(trigger.last_completed_at);
    let next = stepForward(anchor);
    let guard = 0;
    while (next.getTime() <= completedAt.getTime() && guard < 500) {
      next = stepForward(next);
      guard++;
    }
    return next;
  }

  // If never completed and explicit due_at is set, respect due_at
  if (!trigger.last_completed_at && trigger.due_at) {
    return toDate(trigger.due_at);
  }

  // Avoid unused parameter warning if needed
  void asOf;
  return stepForward(anchor);
}

function computeLinkedUsageSummaries(
  thing: Thing,
  metricName: string,
  latestMetricLog: MaintenanceLog | null,
  allTriggers: Trigger[],
  thingMap: Map<string, Thing>
): LinkedUsageSummary[] {
  if (!latestMetricLog || latestMetricLog.metric_value === null) return [];

  const summaries: LinkedUsageSummary[] = [];
  for (const t of allTriggers) {
    if (t.is_deleted || t.status !== 'active' || t.mode !== 'recurring') continue;
    if (t.interval_metric_name !== metricName || t.interval_metric_value === null) continue;

    const triggerThing = thingMap.get(t.thing_id);
    if (!triggerThing) continue;
    const isSameOrChild =
      triggerThing.id === thing.id || triggerThing.parent_id === thing.id;
    if (!isSameOrChild) continue;

    const anchor =
      t.reset_anchor === 'from_completion'
        ? t.last_completed_metric_value ?? t.baseline_metric_value ?? 0
        : t.baseline_metric_value ?? t.last_completed_metric_value ?? 0;

    let target = anchor + t.interval_metric_value;
    if (t.reset_anchor === 'from_baseline' && t.last_completed_metric_value !== null) {
      while (target <= t.last_completed_metric_value) {
        target += t.interval_metric_value;
      }
    }

    const remaining = Math.round((target - latestMetricLog.metric_value) * 100) / 100;
    summaries.push({
      trigger_id: t.id,
      what: t.what,
      metric_name: metricName,
      metric_unit: latestMetricLog.metric_unit ?? 'units',
      last_known_metric: latestMetricLog.metric_value,
      target_metric: target,
      remaining_metric: remaining,
    });
  }

  return summaries;
}

const SEVERITY_ORDER: Record<PromptSeverity, number> = {
  overdue: 0,
  stale: 1,
  due: 2,
  watchlist: 3,
  upcoming: 4,
};

/**
 * Pure deterministic evaluator: returns only prompts that are due, overdue, stale,
 * hitting a watchlist threshold, or (optionally) upcoming.
 */
export function evaluateTriggers(
  dataset: TrackerDataset,
  options: EvaluateOptions = {}
): EvaluatedPrompt[] {
  const asOf = options.asOf ? toDate(options.asOf) : new Date();
  const upcomingDays = options.upcomingDays ?? 14;
  const upcomingMetricThreshold = options.upcomingMetricThreshold ?? 500;
  const includeUpcoming = options.includeUpcoming ?? true;

  const thingMap = new Map<string, Thing>();
  for (const thing of dataset.things) {
    if (!thing.is_deleted) {
      thingMap.set(thing.id, thing);
    }
  }

  const prompts: EvaluatedPrompt[] = [];

  for (const trigger of dataset.triggers) {
    if (trigger.is_deleted || trigger.status !== 'active') continue;
    const thing = thingMap.get(trigger.thing_id);
    if (!thing) continue;

    if (trigger.mode === 'one_time') {
      if (!trigger.due_at) continue;
      const dueDate = toDate(trigger.due_at);
      const daysDelta = diffDays(asOf, dueDate);

      if (daysDelta > 0) {
        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity: 'overdue',
          headline: `${trigger.what} (${thing.name})`,
          reason: `Overdue by ${daysDelta} day${daysDelta === 1 ? '' : 's'} (due ${trigger.due_at.slice(0, 10)})`,
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          due_at: trigger.due_at,
          days_overdue: daysDelta,
        });
      } else if (daysDelta === 0) {
        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity: 'due',
          headline: `${trigger.what} (${thing.name})`,
          reason: `Due today (${trigger.due_at.slice(0, 10)})`,
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          due_at: trigger.due_at,
          days_until_due: 0,
        });
      } else if (includeUpcoming && Math.abs(daysDelta) <= upcomingDays) {
        const until = Math.abs(daysDelta);
        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity: 'upcoming',
          headline: `${trigger.what} (${thing.name})`,
          reason: `Due in ${until} day${until === 1 ? '' : 's'} (${trigger.due_at.slice(0, 10)})`,
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          due_at: trigger.due_at,
          days_until_due: until,
        });
      }
      continue;
    }

    if (trigger.mode === 'recurring') {
      const reasons: string[] = [];
      let severity: PromptSeverity | null = null;
      let dueAtIso: string | null = null;
      let daysOverdue: number | null = null;
      let daysUntil: number | null = null;
      let latestMetricValue: number | null = null;
      let remainingMetric: number | null = null;
      let metricUnit: string | null = null;

      // Time-based check
      const nextDueDate = computeNextTimeDue(trigger, asOf);
      if (nextDueDate) {
        dueAtIso = nextDueDate.toISOString().slice(0, 10);
        const daysDelta = diffDays(asOf, nextDueDate);
        if (daysDelta > 0) {
          severity = 'overdue';
          daysOverdue = daysDelta;
          reasons.push(`Overdue by ${daysDelta}d (due ${dueAtIso})`);
        } else if (daysDelta === 0) {
          severity = severity ?? 'due';
          daysUntil = 0;
          reasons.push(`Due today (${dueAtIso})`);
        } else if (includeUpcoming && Math.abs(daysDelta) <= upcomingDays) {
          severity = severity ?? 'upcoming';
          daysUntil = Math.abs(daysDelta);
          reasons.push(`Due in ${daysUntil}d (${dueAtIso})`);
        }
      }

      // Usage/metric-based check (whichever comes first)
      if (trigger.interval_metric_name && trigger.interval_metric_value !== null) {
        const latestLog = getLatestMetricLog(
          dataset.logs,
          thing,
          trigger.interval_metric_name
        );
        if (latestLog && latestLog.metric_value !== null) {
          latestMetricValue = latestLog.metric_value;
          metricUnit = latestLog.metric_unit ?? 'miles';
          const anchor =
            trigger.reset_anchor === 'from_completion'
              ? trigger.last_completed_metric_value ?? trigger.baseline_metric_value ?? 0
              : trigger.baseline_metric_value ?? trigger.last_completed_metric_value ?? 0;

          let target = anchor + trigger.interval_metric_value;
          if (
            trigger.reset_anchor === 'from_baseline' &&
            trigger.last_completed_metric_value !== null
          ) {
            while (target <= trigger.last_completed_metric_value) {
              target += trigger.interval_metric_value;
            }
          }

          remainingMetric = Math.round((target - latestLog.metric_value) * 100) / 100;
          if (remainingMetric < 0) {
            severity = 'overdue';
            reasons.push(
              `Overdue by ${Math.abs(remainingMetric).toLocaleString()} ${metricUnit} (at ${latestMetricValue.toLocaleString()} / ${target.toLocaleString()})`
            );
          } else if (remainingMetric === 0) {
            if (severity !== 'overdue') severity = 'due';
            reasons.push(`Reached target ${target.toLocaleString()} ${metricUnit}`);
          } else if (includeUpcoming && remainingMetric <= upcomingMetricThreshold) {
            if (!severity) severity = 'upcoming';
            reasons.push(
              `${remainingMetric.toLocaleString()} ${metricUnit} remaining (at ${latestMetricValue.toLocaleString()} / ${target.toLocaleString()})`
            );
          }
        }
      }

      if (severity) {
        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity,
          headline: `${trigger.what} (${thing.name})`,
          reason: reasons.join(' • '),
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          due_at: dueAtIso,
          days_overdue: daysOverdue,
          days_until_due: daysUntil,
          latest_metric_value: latestMetricValue,
          remaining_metric: remainingMetric,
          metric_unit: metricUnit,
        });
      }
      continue;
    }

    if (trigger.mode === 'check_in') {
      const metricName = trigger.interval_metric_name;
      const latestLog = metricName
        ? getLatestMetricLog(dataset.logs, thing, metricName)
        : null;

      const lastDate = latestLog
        ? toDate(latestLog.occurred_at)
        : trigger.last_completed_at
          ? toDate(trigger.last_completed_at)
          : trigger.baseline_at
            ? toDate(trigger.baseline_at)
            : null;

      const daysSince = lastDate ? diffDays(asOf, lastDate) : Infinity;
      const staleLimit = trigger.stale_after_days ?? 60;
      const cadenceDays = trigger.interval_days ?? 30;

      const linkedSummaries = metricName
        ? computeLinkedUsageSummaries(
            thing,
            metricName,
            latestLog,
            dataset.triggers,
            thingMap
          )
        : [];

      if (daysSince > staleLimit) {
        const linkedText =
          linkedSummaries.length > 0
            ? ` • Last known: ${linkedSummaries
                .map(
                  (s) =>
                    `${s.what}: ${
                      s.remaining_metric >= 0
                        ? `${s.remaining_metric.toLocaleString()} ${s.metric_unit} left`
                        : `${Math.abs(s.remaining_metric).toLocaleString()} ${s.metric_unit} overdue`
                    }`
                )
                .join('; ')}`
            : '';

        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity: 'stale',
          headline: `Stale check-in: ${trigger.what} (${thing.name})`,
          reason:
            (Number.isFinite(daysSince)
              ? `No update in ${daysSince} days (stale threshold: ${staleLimit}d)`
              : `No baseline reading recorded yet`) + linkedText,
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          days_since_last_log: Number.isFinite(daysSince) ? daysSince : null,
          latest_metric_value: latestLog?.metric_value ?? null,
          metric_unit: latestLog?.metric_unit ?? null,
          linked_usage_summaries: linkedSummaries,
        });
      } else if (daysSince >= cadenceDays) {
        prompts.push({
          trigger_id: trigger.id,
          thing_id: thing.id,
          thing_name: thing.name,
          mode: trigger.mode,
          severity: 'due',
          headline: `Check-in due: ${trigger.what} (${thing.name})`,
          reason: `Last updated ${daysSince} days ago (cadence: every ${cadenceDays}d)`,
          who: trigger.who,
          what: trigger.what,
          how_to: trigger.how_to,
          days_since_last_log: daysSince,
          latest_metric_value: latestLog?.metric_value ?? null,
          metric_unit: latestLog?.metric_unit ?? null,
          linked_usage_summaries: linkedSummaries,
        });
      }
      continue;
    }

    if (trigger.mode === 'watchlist') {
      // 1. Expected lifespan % check
      if (
        trigger.warn_at_life_pct !== null &&
        thing.purchase_date &&
        thing.expected_life_months &&
        thing.expected_life_months > 0
      ) {
        const purchasedAt = toDate(thing.purchase_date);
        const elapsedMonths = monthsBetween(asOf, purchasedAt);
        const lifePct = Math.round((elapsedMonths / thing.expected_life_months) * 100);

        if (lifePct >= trigger.warn_at_life_pct) {
          prompts.push({
            trigger_id: trigger.id,
            thing_id: thing.id,
            thing_name: thing.name,
            mode: trigger.mode,
            severity: 'watchlist',
            headline: `Watchlist (${lifePct}% life): ${trigger.what} (${thing.name})`,
            reason: `${thing.name} is at ~${lifePct}% of its ${thing.expected_life_months}-month expected life (purchased ${thing.purchase_date})`,
            who: trigger.who,
            what: trigger.what,
            how_to: trigger.how_to,
            life_pct: lifePct,
          });
          continue;
        }
      }

      // 2. Seasonal month check (e.g., pre-winter heater check in October)
      if (trigger.seasonal_month !== null) {
        const currentMonth = asOf.getUTCMonth() + 1;
        const currentYear = asOf.getUTCFullYear();
        if (currentMonth === trigger.seasonal_month) {
          const completedThisYear =
            trigger.last_completed_at !== null &&
            toDate(trigger.last_completed_at).getUTCFullYear() === currentYear;

          if (!completedThisYear) {
            prompts.push({
              trigger_id: trigger.id,
              thing_id: thing.id,
              thing_name: thing.name,
              mode: trigger.mode,
              severity: 'watchlist',
              headline: `Seasonal check: ${trigger.what} (${thing.name})`,
              reason: `Scheduled seasonal check for month ${trigger.seasonal_month} (not yet logged in ${currentYear})`,
              who: trigger.who,
              what: trigger.what,
              how_to: trigger.how_to,
            });
          }
        }
      }
    }
  }

  return prompts.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
