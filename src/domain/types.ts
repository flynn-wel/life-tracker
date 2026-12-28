import type { SyncMetadata, SyncStatus } from '../db';

export type ThingCategory =
  | 'vehicle'
  | 'component'
  | 'appliance'
  | 'space'
  | 'project'
  | 'other';

export interface ReceiptMetadata {
  vendor?: string;
  receipt_number?: string;
  external_link?: string;
  notes?: string;
}

export interface Thing extends SyncMetadata {
  parent_id: string | null;
  project_id: string | null;
  name: string;
  category: ThingCategory;
  model: string | null;
  serial_number: string | null;
  purchase_date: string | null; // ISO date YYYY-MM-DD
  purchase_location: string | null;
  cost_cents: number | null;
  estimated_value_cents: number | null;
  expected_life_months: number | null;
  warranty_until: string | null; // ISO date YYYY-MM-DD
  receipt_meta: ReceiptMetadata | null;
  attributes: Record<string, string>;
  client_id: string;
  created_at: string;
}

export type LogType =
  | 'odometer'
  | 'maintenance'
  | 'inspection'
  | 'cleaning'
  | 'repair'
  | 'purchase'
  | 'note';

export interface MaintenanceLog extends SyncMetadata {
  thing_id: string;
  trigger_id: string | null;
  log_type: LogType;
  occurred_at: string; // ISO 8601 UTC timestamp
  metric_name: string | null; // e.g. 'odometer_miles', 'tread_depth_32nds'
  metric_value: number | null;
  metric_unit: string | null; // e.g. 'miles', '32nds'
  cost_cents: number | null;
  provider: string | null;
  summary: string;
  details: Record<string, string>;
  client_id: string;
  created_at: string;
}

export type TriggerMode = 'one_time' | 'recurring' | 'check_in' | 'watchlist';
export type TriggerStatus = 'active' | 'completed' | 'paused';
export type ResetAnchor = 'from_completion' | 'from_baseline';

export interface HowToGuide {
  steps: string[];
  specs?: Record<string, string>;
  notes?: string;
}

export interface Trigger extends SyncMetadata {
  thing_id: string;
  mode: TriggerMode;
  who: string;
  what: string;
  how_to: HowToGuide;
  due_at: string | null; // ISO date or timestamp
  interval_days: number | null;
  interval_months: number | null;
  interval_metric_name: string | null;
  interval_metric_value: number | null;
  reset_anchor: ResetAnchor;
  baseline_at: string | null;
  baseline_metric_value: number | null;
  stale_after_days: number | null;
  warn_at_life_pct: number | null;
  seasonal_month: number | null; // 1-12
  status: TriggerStatus;
  last_completed_at: string | null;
  last_completed_metric_value: number | null;
  client_id: string;
  created_at: string;
}

export type PromptSeverity = 'overdue' | 'stale' | 'due' | 'watchlist' | 'upcoming';

export interface LinkedUsageSummary {
  trigger_id: string;
  what: string;
  metric_name: string;
  metric_unit: string;
  last_known_metric: number;
  target_metric: number;
  remaining_metric: number;
}

export interface EvaluatedPrompt {
  trigger_id: string;
  thing_id: string;
  thing_name: string;
  mode: TriggerMode;
  severity: PromptSeverity;
  headline: string;
  reason: string;
  who: string;
  what: string;
  how_to: HowToGuide;
  due_at?: string | null;
  days_overdue?: number | null;
  days_until_due?: number | null;
  days_since_last_log?: number | null;
  latest_metric_value?: number | null;
  remaining_metric?: number | null;
  metric_unit?: string | null;
  life_pct?: number | null;
  linked_usage_summaries?: LinkedUsageSummary[];
}

export interface TrackerDataset {
  things: Thing[];
  triggers: Trigger[];
  logs: MaintenanceLog[];
}

export type IntakeOperation =
  | {
      op: 'append_log';
      thing_id: string;
      trigger_id?: string | null;
      log_type: LogType;
      occurred_at?: string;
      metric_name?: string | null;
      metric_value?: number | null;
      metric_unit?: string | null;
      cost_cents?: number | null;
      provider?: string | null;
      summary: string;
      details?: Record<string, string>;
    }
  | {
      op: 'upsert_thing';
      id?: string;
      parent_id?: string | null;
      project_id?: string | null;
      name: string;
      category: ThingCategory;
      model?: string | null;
      serial_number?: string | null;
      purchase_date?: string | null;
      purchase_location?: string | null;
      cost_cents?: number | null;
      estimated_value_cents?: number | null;
      expected_life_months?: number | null;
      warranty_until?: string | null;
      receipt_meta?: ReceiptMetadata | null;
      attributes?: Record<string, string>;
    }
  | {
      op: 'update_thing';
      id: string;
      patch: Partial<
        Pick<
          Thing,
          | 'parent_id'
          | 'project_id'
          | 'name'
          | 'category'
          | 'model'
          | 'serial_number'
          | 'purchase_date'
          | 'purchase_location'
          | 'cost_cents'
          | 'estimated_value_cents'
          | 'expected_life_months'
          | 'warranty_until'
          | 'receipt_meta'
          | 'attributes'
        >
      >;
    }
  | {
      op: 'complete_trigger';
      trigger_id: string;
      occurred_at?: string;
      metric_value?: number | null;
      cost_cents?: number | null;
      provider?: string | null;
      summary?: string;
    }
  | {
      op: 'soft_delete_thing';
      id: string;
    }
  | {
      op: 'soft_delete_trigger';
      id: string;
    }
  | {
      op: 'soft_delete_log';
      id: string;
    };

export interface IntakePatch {
  source?: string;
  operations: IntakeOperation[];
  confirm_hash?: string;
}

export interface PatchDiffEntry {
  op: IntakeOperation['op'];
  target: string;
  summary: string;
  requires_confirmation: boolean;
  reason?: string;
}

export interface PatchEvaluationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requires_confirmation: boolean;
  confirm_hash: string;
  diffs: PatchDiffEntry[];
}

export type { SyncMetadata, SyncStatus };
