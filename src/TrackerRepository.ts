import { db as defaultDb, type LocalTasksDB, type SyncMetadata } from './db';
import {
  mergeByUpdatedAt,
  parseJsonlLogs,
  serializeLogsToJsonlFiles,
  type DriveFolderSnapshot,
} from './domain/driveFormat';
import { evaluateTriggers, type EvaluateOptions } from './domain/evaluator';
import { evaluateIntakePatch } from './domain/intake';
import type {
  EvaluatedPrompt,
  HowToGuide,
  IntakePatch,
  LogType,
  MaintenanceLog,
  PatchEvaluationResult,
  ReceiptMetadata,
  ResetAnchor,
  Thing,
  ThingCategory,
  TrackerDataset,
  Trigger,
  TriggerMode,
  TriggerStatus,
} from './domain/types';
import { taskRepository } from './TaskRepository';

export interface CreateThingInput {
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

export type UpdateThingInput = Partial<Omit<CreateThingInput, 'id'>>;

export interface CreateLogInput {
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

export interface CreateTriggerInput {
  thing_id: string;
  mode: TriggerMode;
  who: string;
  what: string;
  how_to: HowToGuide;
  due_at?: string | null;
  interval_days?: number | null;
  interval_months?: number | null;
  interval_metric_name?: string | null;
  interval_metric_value?: number | null;
  reset_anchor?: ResetAnchor;
  baseline_at?: string | null;
  baseline_metric_value?: number | null;
  stale_after_days?: number | null;
  warn_at_life_pct?: number | null;
  seasonal_month?: number | null;
  status?: TriggerStatus;
}

export type UpdateTriggerInput = Partial<CreateTriggerInput> & {
  last_completed_at?: string | null;
  last_completed_metric_value?: number | null;
};

export interface ApplyPatchResponse {
  status: 'applied' | 'confirmation_required' | 'invalid';
  evaluation: PatchEvaluationResult;
  applied_count: number;
}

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

export function getOrCreateClientId(): string {
  const storageKey = 'life_tracker_client_id';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(storageKey);
      if (existing) return existing;
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const prefix = isMobile ? 'phone' : 'pc';
      const created = `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
      window.localStorage.setItem(storageKey, created);
      return created;
    }
  } catch {
    // Fallback for test/SSR environments
  }
  return 'local-test';
}

function createSyncMeta(id?: string): SyncMetadata {
  return {
    id: id ?? crypto.randomUUID(),
    updated_at: generateIsoTimestamp(),
    is_deleted: false,
    sync_status: 'pending',
  };
}

/**
 * Centralized repository for Things, Logs, and Triggers.
 * Enforces AGENTS.md rules:
 * 1. Single gateway to IndexedDB (UI never accesses Dexie directly).
 * 2. Client-generated UUIDs via crypto.randomUUID().
 * 3. Soft deletes only (is_deleted: true, updated_at, sync_status: 'pending').
 * 4. SyncMetadata on every record and mutation.
 */
export class TrackerRepository {
  private readonly db: LocalTasksDB;
  private readonly clientId: string;

  constructor(database: LocalTasksDB = defaultDb, clientId?: string) {
    this.db = database;
    this.clientId = clientId ?? getOrCreateClientId();
  }

  getClientId(): string {
    return this.clientId;
  }

  // ---------------------------------------------------------------------------
  // Things (Items / Assets / Spaces)
  // ---------------------------------------------------------------------------

  async createThing(input: CreateThingInput): Promise<Thing> {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error('Thing name cannot be empty');

    const meta = createSyncMeta(input.id);
    const thing: Thing = {
      ...meta,
      parent_id: input.parent_id ?? null,
      project_id: input.project_id ?? null,
      name: trimmed,
      category: input.category,
      model: input.model?.trim() || null,
      serial_number: input.serial_number?.trim() || null,
      purchase_date: input.purchase_date || null,
      purchase_location: input.purchase_location?.trim() || null,
      cost_cents: input.cost_cents ?? null,
      estimated_value_cents: input.estimated_value_cents ?? null,
      expected_life_months: input.expected_life_months ?? null,
      warranty_until: input.warranty_until || null,
      receipt_meta: input.receipt_meta ?? null,
      attributes: input.attributes ? { ...input.attributes } : {},
      client_id: this.clientId,
      created_at: meta.updated_at,
    };

    await this.db.things.put(thing);
    return thing;
  }

  async getAllThings(includeDeleted = false): Promise<Thing[]> {
    const all = await this.db.things.toArray();
    return (includeDeleted ? all : all.filter((t) => !t.is_deleted)).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  async getThingById(id: string, includeDeleted = false): Promise<Thing | undefined> {
    const thing = await this.db.things.get(id);
    if (!thing) return undefined;
    if (thing.is_deleted && !includeDeleted) return undefined;
    return thing;
  }

  async updateThing(id: string, patch: UpdateThingInput): Promise<Thing> {
    const existing = await this.db.things.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Thing not found: ${id}`);
    }

    const updated: Thing = {
      ...existing,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      attributes:
        patch.attributes !== undefined
          ? { ...existing.attributes, ...patch.attributes }
          : existing.attributes,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
      client_id: this.clientId,
    };

    await this.db.things.put(updated);
    return updated;
  }

  async softDeleteThing(id: string): Promise<Thing> {
    const existing = await this.db.things.get(id);
    if (!existing) throw new Error(`Thing not found: ${id}`);

    const deleted: Thing = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
      client_id: this.clientId,
    };
    await this.db.things.put(deleted);
    return deleted;
  }

  // ---------------------------------------------------------------------------
  // Logs (Append-Only Telemetry & History)
  // ---------------------------------------------------------------------------

  async appendLog(input: CreateLogInput): Promise<MaintenanceLog> {
    const trimmed = input.summary.trim();
    if (!trimmed) throw new Error('Log summary cannot be empty');

    const meta = createSyncMeta();
    const log: MaintenanceLog = {
      ...meta,
      thing_id: input.thing_id,
      trigger_id: input.trigger_id ?? null,
      log_type: input.log_type,
      occurred_at: input.occurred_at ?? meta.updated_at,
      metric_name: input.metric_name ?? null,
      metric_value: input.metric_value ?? null,
      metric_unit: input.metric_unit ?? null,
      cost_cents: input.cost_cents ?? null,
      provider: input.provider?.trim() || null,
      summary: trimmed,
      details: input.details ? { ...input.details } : {},
      client_id: this.clientId,
      created_at: meta.updated_at,
    };

    await this.db.logs.add(log);
    return log;
  }

  async getAllLogs(includeDeleted = false): Promise<MaintenanceLog[]> {
    const all = await this.db.logs.toArray();
    return (includeDeleted ? all : all.filter((l) => !l.is_deleted)).sort((a, b) =>
      b.occurred_at.localeCompare(a.occurred_at)
    );
  }

  async softDeleteLog(id: string): Promise<MaintenanceLog> {
    const existing = await this.db.logs.get(id);
    if (!existing) throw new Error(`Log not found: ${id}`);

    const voided: MaintenanceLog = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
      client_id: this.clientId,
    };
    await this.db.logs.put(voided);
    return voided;
  }

  // ---------------------------------------------------------------------------
  // Triggers (One-Time, Recurring, Check-In, Watchlist)
  // ---------------------------------------------------------------------------

  async createTrigger(input: CreateTriggerInput): Promise<Trigger> {
    const meta = createSyncMeta();
    const trigger: Trigger = {
      ...meta,
      thing_id: input.thing_id,
      mode: input.mode,
      who: input.who.trim() || 'Me',
      what: input.what.trim(),
      how_to: {
        steps: [...(input.how_to.steps ?? [])],
        specs: input.how_to.specs ? { ...input.how_to.specs } : undefined,
        notes: input.how_to.notes,
      },
      due_at: input.due_at ?? null,
      interval_days: input.interval_days ?? null,
      interval_months: input.interval_months ?? null,
      interval_metric_name: input.interval_metric_name ?? null,
      interval_metric_value: input.interval_metric_value ?? null,
      reset_anchor: input.reset_anchor ?? 'from_completion',
      baseline_at: input.baseline_at ?? meta.updated_at,
      baseline_metric_value: input.baseline_metric_value ?? null,
      stale_after_days: input.stale_after_days ?? null,
      warn_at_life_pct: input.warn_at_life_pct ?? null,
      seasonal_month: input.seasonal_month ?? null,
      status: input.status ?? 'active',
      last_completed_at: null,
      last_completed_metric_value: null,
      client_id: this.clientId,
      created_at: meta.updated_at,
    };

    await this.db.triggers.add(trigger);
    return trigger;
  }

  async getAllTriggers(includeDeleted = false): Promise<Trigger[]> {
    const all = await this.db.triggers.toArray();
    return (includeDeleted ? all : all.filter((t) => !t.is_deleted)).sort((a, b) =>
      a.what.localeCompare(b.what)
    );
  }

  async updateTrigger(id: string, patch: UpdateTriggerInput): Promise<Trigger> {
    const existing = await this.db.triggers.get(id);
    if (!existing || existing.is_deleted) {
      throw new Error(`Trigger not found: ${id}`);
    }

    const updated: Trigger = {
      ...existing,
      ...patch,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
      client_id: this.clientId,
    };
    await this.db.triggers.put(updated);
    return updated;
  }

  async softDeleteTrigger(id: string): Promise<Trigger> {
    const existing = await this.db.triggers.get(id);
    if (!existing) throw new Error(`Trigger not found: ${id}`);

    const deleted: Trigger = {
      ...existing,
      is_deleted: true,
      updated_at: generateIsoTimestamp(existing.updated_at),
      sync_status: 'pending',
      client_id: this.clientId,
    };
    await this.db.triggers.put(deleted);
    return deleted;
  }

  async completeTrigger(
    triggerId: string,
    opts?: {
      occurred_at?: string;
      metric_value?: number | null;
      cost_cents?: number | null;
      provider?: string | null;
      summary?: string;
    }
  ): Promise<{ trigger: Trigger; log: MaintenanceLog }> {
    const existing = await this.db.triggers.get(triggerId);
    if (!existing || existing.is_deleted) {
      throw new Error(`Trigger not found: ${triggerId}`);
    }

    const occurredAt = opts?.occurred_at ?? generateIsoTimestamp();
    const log = await this.appendLog({
      thing_id: existing.thing_id,
      trigger_id: existing.id,
      log_type: existing.mode === 'check_in' ? 'odometer' : 'maintenance',
      occurred_at: occurredAt,
      metric_name: existing.interval_metric_name,
      metric_value: opts?.metric_value ?? null,
      metric_unit: existing.interval_metric_name === 'odometer_miles' ? 'miles' : null,
      cost_cents: opts?.cost_cents ?? null,
      provider: opts?.provider ?? null,
      summary: opts?.summary?.trim() || `Completed: ${existing.what}`,
    });

    const updated = await this.updateTrigger(existing.id, {
      status: existing.mode === 'one_time' ? 'completed' : existing.status,
      last_completed_at: occurredAt,
      last_completed_metric_value:
        opts?.metric_value !== undefined
          ? opts.metric_value
          : existing.last_completed_metric_value,
    });

    return { trigger: updated, log };
  }

  // ---------------------------------------------------------------------------
  // Dataset, Evaluation & Ephemeral Intake Patch Gate
  // ---------------------------------------------------------------------------

  async getDataset(includeDeleted = false): Promise<TrackerDataset> {
    const [things, triggers, logs] = await Promise.all([
      this.getAllThings(includeDeleted),
      this.getAllTriggers(includeDeleted),
      this.getAllLogs(includeDeleted),
    ]);
    return { things, triggers, logs };
  }

  async evaluatePrompts(options?: EvaluateOptions): Promise<EvaluatedPrompt[]> {
    const dataset = await this.getDataset(false);
    return evaluateTriggers(dataset, options);
  }

  async previewIntakePatch(patch: IntakePatch): Promise<PatchEvaluationResult> {
    const dataset = await this.getDataset(false);
    return evaluateIntakePatch(patch, dataset);
  }

  async applyIntakePatch(patch: IntakePatch): Promise<ApplyPatchResponse> {
    const dataset = await this.getDataset(false);
    const evaluation = evaluateIntakePatch(patch, dataset);

    if (!evaluation.valid) {
      return { status: 'invalid', evaluation, applied_count: 0 };
    }

    if (
      evaluation.requires_confirmation &&
      patch.confirm_hash !== evaluation.confirm_hash
    ) {
      return { status: 'confirmation_required', evaluation, applied_count: 0 };
    }

    let appliedCount = 0;
    for (const op of patch.operations) {
      if (op.op === 'append_log') {
        await this.appendLog(op);
        appliedCount++;
      } else if (op.op === 'upsert_thing') {
        await this.createThing(op);
        appliedCount++;
      } else if (op.op === 'update_thing') {
        await this.updateThing(op.id, op.patch);
        appliedCount++;
      } else if (op.op === 'complete_trigger') {
        await this.completeTrigger(op.trigger_id, op);
        appliedCount++;
      } else if (op.op === 'soft_delete_thing') {
        await this.softDeleteThing(op.id);
        appliedCount++;
      } else if (op.op === 'soft_delete_trigger') {
        await this.softDeleteTrigger(op.id);
        appliedCount++;
      } else if (op.op === 'soft_delete_log') {
        await this.softDeleteLog(op.id);
        appliedCount++;
      }
    }

    return { status: 'applied', evaluation, applied_count: appliedCount };
  }

  // ---------------------------------------------------------------------------
  // Option 1 Google Drive JSON / JSONL Snapshot Export & Merge Import
  // ---------------------------------------------------------------------------

  async exportDriveSnapshot(): Promise<DriveFolderSnapshot> {
    const [things, triggers, logs, tasksJson] = await Promise.all([
      this.getAllThings(true),
      this.getAllTriggers(true),
      this.getAllLogs(true),
      taskRepository.exportBackup(),
    ]);

    const parsedTasks = JSON.parse(tasksJson) as {
      data: DriveFolderSnapshot['tasksBundle'];
    };

    return {
      version: 1,
      exported_at: generateIsoTimestamp(),
      things,
      triggers,
      logFiles: serializeLogsToJsonlFiles(logs),
      tasksBundle: parsedTasks.data,
    };
  }

  async importDriveSnapshot(
    snapshot: DriveFolderSnapshot,
    options?: { markSynced?: boolean }
  ): Promise<{ things: number; triggers: number; logs: number }> {
    const [localThings, localTriggers, localLogs] = await Promise.all([
      this.getAllThings(true),
      this.getAllTriggers(true),
      this.getAllLogs(true),
    ]);

    const remoteLogs: MaintenanceLog[] = [];
    for (const content of Object.values(snapshot.logFiles ?? {})) {
      remoteLogs.push(...parseJsonlLogs(content));
    }

    const mergedThings = mergeByUpdatedAt(localThings, snapshot.things ?? []).map(
      (item) =>
        options?.markSynced ? { ...item, sync_status: 'synced' as const } : item
    );
    const mergedTriggers = mergeByUpdatedAt(
      localTriggers,
      snapshot.triggers ?? []
    ).map((item) =>
      options?.markSynced ? { ...item, sync_status: 'synced' as const } : item
    );
    const mergedLogs = mergeByUpdatedAt(localLogs, remoteLogs).map((item) =>
      options?.markSynced ? { ...item, sync_status: 'synced' as const } : item
    );

    await this.db.transaction(
      'rw',
      this.db.things,
      this.db.triggers,
      this.db.logs,
      async () => {
        if (mergedThings.length > 0) await this.db.things.bulkPut(mergedThings);
        if (mergedTriggers.length > 0) await this.db.triggers.bulkPut(mergedTriggers);
        if (mergedLogs.length > 0) await this.db.logs.bulkPut(mergedLogs);
      }
    );

    if (snapshot.tasksBundle) {
      await taskRepository.importBackup(
        JSON.stringify({
          version: 1,
          exported_at: snapshot.exported_at,
          data: snapshot.tasksBundle,
        }),
        { merge: true, markPending: false }
      );
    }

    return {
      things: mergedThings.length,
      triggers: mergedTriggers.length,
      logs: mergedLogs.length,
    };
  }

  // ---------------------------------------------------------------------------
  // One-Click Realistic Starter Data
  // ---------------------------------------------------------------------------

  async seedSampleData(): Promise<void> {
    const existing = await this.getAllThings(false);
    if (existing.length > 0) return;

    const car = await this.createThing({
      name: '2020 Subaru Outback',
      category: 'vehicle',
      model: 'Outback Limited 2.5L',
      purchase_date: '2020-06-15',
      purchase_location: 'Local Subaru Dealer',
      cost_cents: 3350000,
      estimated_value_cents: 2150000,
      expected_life_months: 180,
      attributes: { oil_weight: '0W-20 Full Synthetic', tire_size: '225/60R18' },
    });

    const battery = await this.createThing({
      parent_id: car.id,
      name: 'Car Battery (Interstate AGM)',
      category: 'component',
      model: 'Group 25 AGM',
      purchase_date: '2023-06-10',
      purchase_location: 'Costco Wholesale',
      cost_cents: 17999,
      expected_life_months: 48,
      warranty_until: '2026-06-10',
      receipt_meta: { vendor: 'Costco', receipt_number: 'COS-482910' },
    });

    const heater = await this.createThing({
      name: 'Home Furnace / Heater',
      category: 'appliance',
      model: 'Trane XV80',
      purchase_date: '2019-10-01',
      purchase_location: 'Front Range HVAC',
      cost_cents: 420000,
      expected_life_months: 180,
      attributes: { filter_size: '16x25x1 MERV 11' },
    });

    // Stale odometer log (75 days ago) to showcase >60d check-in + remaining miles calculation
    const seventyFiveDaysAgo = new Date(Date.now() - 75 * 86_400_000).toISOString();
    await this.appendLog({
      thing_id: car.id,
      log_type: 'odometer',
      occurred_at: seventyFiveDaysAgo,
      metric_name: 'odometer_miles',
      metric_value: 64200,
      metric_unit: 'miles',
      summary: 'Monthly dashboard odometer check-in',
    });

    await this.createTrigger({
      thing_id: car.id,
      mode: 'check_in',
      who: 'Me',
      what: 'Odometer photo check-in',
      interval_days: 30,
      stale_after_days: 60,
      interval_metric_name: 'odometer_miles',
      how_to: {
        steps: [
          'Snap photo of dashboard odometer (do not archive photo)',
          'Send to Gemini or log mileage in app',
          'Review remaining miles for oil change & tire rotation',
        ],
      },
    });

    await this.createTrigger({
      thing_id: car.id,
      mode: 'recurring',
      who: 'Me / Quick Lube',
      what: 'Oil & Filter Change',
      interval_months: 6,
      interval_metric_name: 'odometer_miles',
      interval_metric_value: 5000,
      baseline_metric_value: 60000,
      baseline_at: new Date(Date.now() - 140 * 86_400_000).toISOString(),
      reset_anchor: 'from_completion',
      how_to: {
        steps: [
          'Confirm 0W-20 full synthetic (4.4 qt)',
          'Replace oil filter & crush washer',
          'Log receipt cost, shop name, and odometer reading',
        ],
        specs: { oil: '0W-20 Full Synthetic', capacity: '4.4 qt', filter: 'OEM 15208AA160' },
      },
    });

    await this.createTrigger({
      thing_id: car.id,
      mode: 'recurring',
      who: 'Discount Tire',
      what: 'Tire Rotation & Tread Check',
      interval_metric_name: 'odometer_miles',
      interval_metric_value: 6000,
      baseline_metric_value: 60000,
      reset_anchor: 'from_completion',
      how_to: {
        steps: [
          'Free rotation at Discount Tire',
          'Record tread depth in 32nds for all 4 tires',
          'Check PSI (35 front / 33 rear)',
        ],
      },
    });

    await this.createTrigger({
      thing_id: battery.id,
      mode: 'watchlist',
      who: 'Me / AutoZone',
      what: 'Test car battery health before failure',
      warn_at_life_pct: 80,
      how_to: {
        steps: [
          'Run free load test at AutoZone or O’Reilly',
          'Check Costco warranty date before replacing',
        ],
      },
    });

    await this.createTrigger({
      thing_id: heater.id,
      mode: 'watchlist',
      who: 'Me',
      what: 'Pre-winter heater check & filter swap',
      seasonal_month: new Date().getUTCMonth() + 1,
      how_to: {
        steps: [
          'Replace 16x25x1 MERV 11 furnace filter (check airflow arrow)',
          'Test thermostat heat cycle for 15 minutes',
          'Verify carbon monoxide detector batteries',
        ],
        specs: { filter_size: '16x25x1 MERV 11' },
      },
    });
  }
}

export const trackerRepository = new TrackerRepository();
