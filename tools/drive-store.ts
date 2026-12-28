import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  parseJsonlLogs,
  serializeLogsToJsonlFiles,
} from '../src/domain/driveFormat.ts';
import { evaluateIntakePatch } from '../src/domain/intake.ts';
import type {
  IntakePatch,
  MaintenanceLog,
  Thing,
  TrackerDataset,
  Trigger,
} from '../src/domain/types.ts';

/**
 * Path-locked Option 1 Google Drive folder store for Node.js (MCP server & cron evaluator).
 * Refuses to read or write any path outside its configured rootDir.
 */
export class DriveFolderStore {
  private readonly rootDir: string;
  private readonly clientId: string;

  constructor(rootDir: string, clientId = 'gemini-mcp') {
    this.rootDir = path.resolve(rootDir);
    this.clientId = clientId;
  }

  private resolveSafe(...segments: string[]): string {
    const target = path.resolve(this.rootDir, ...segments);
    if (target !== this.rootDir && !target.startsWith(this.rootDir + path.sep)) {
      throw new Error(`Path escape blocked: ${target}`);
    }
    return target;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    fs.mkdirSync(this.resolveSafe('logs'), { recursive: true });
  }

  loadDataset(includeDeleted = false): TrackerDataset {
    this.ensureDirs();
    const thingsPath = this.resolveSafe('things.json');
    const triggersPath = this.resolveSafe('triggers.json');
    const logsDir = this.resolveSafe('logs');

    const things: Thing[] = fs.existsSync(thingsPath)
      ? (JSON.parse(fs.readFileSync(thingsPath, 'utf8')) as Thing[])
      : [];
    const triggers: Trigger[] = fs.existsSync(triggersPath)
      ? (JSON.parse(fs.readFileSync(triggersPath, 'utf8')) as Trigger[])
      : [];

    const logs: MaintenanceLog[] = [];
    if (fs.existsSync(logsDir)) {
      for (const file of fs.readdirSync(logsDir)) {
        if (!file.endsWith('.jsonl')) continue;
        const content = fs.readFileSync(this.resolveSafe('logs', file), 'utf8');
        logs.push(...parseJsonlLogs(content));
      }
    }

    if (includeDeleted) {
      return { things, triggers, logs };
    }
    return {
      things: things.filter((t) => !t.is_deleted),
      triggers: triggers.filter((t) => !t.is_deleted),
      logs: logs.filter((l) => !l.is_deleted),
    };
  }

  saveDataset(dataset: TrackerDataset): void {
    this.ensureDirs();
    fs.writeFileSync(
      this.resolveSafe('things.json'),
      JSON.stringify(dataset.things, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      this.resolveSafe('triggers.json'),
      JSON.stringify(dataset.triggers, null, 2),
      'utf8'
    );

    const logFiles = serializeLogsToJsonlFiles(dataset.logs);
    for (const [fileName, content] of Object.entries(logFiles)) {
      fs.writeFileSync(this.resolveSafe('logs', fileName), content, 'utf8');
    }
  }

  applyIntakePatch(patch: IntakePatch) {
    const full = this.loadDataset(true);
    const active: TrackerDataset = {
      things: full.things.filter((t) => !t.is_deleted),
      triggers: full.triggers.filter((t) => !t.is_deleted),
      logs: full.logs.filter((l) => !l.is_deleted),
    };

    const evaluation = evaluateIntakePatch(patch, active);
    if (!evaluation.valid) {
      return { status: 'invalid' as const, evaluation, applied_count: 0 };
    }
    if (
      evaluation.requires_confirmation &&
      patch.confirm_hash !== evaluation.confirm_hash
    ) {
      return { status: 'confirmation_required' as const, evaluation, applied_count: 0 };
    }

    const now = new Date().toISOString();
    let appliedCount = 0;

    for (const op of patch.operations) {
      if (op.op === 'append_log') {
        full.logs.push({
          id: crypto.randomUUID(),
          thing_id: op.thing_id,
          trigger_id: op.trigger_id ?? null,
          log_type: op.log_type,
          occurred_at: op.occurred_at ?? now,
          metric_name: op.metric_name ?? null,
          metric_value: op.metric_value ?? null,
          metric_unit: op.metric_unit ?? null,
          cost_cents: op.cost_cents ?? null,
          provider: op.provider ?? null,
          summary: op.summary,
          details: op.details ?? {},
          client_id: this.clientId,
          created_at: now,
          updated_at: now,
          is_deleted: false,
          sync_status: 'pending',
        });
        appliedCount++;
      } else if (op.op === 'upsert_thing') {
        const id = op.id ?? crypto.randomUUID();
        const idx = full.things.findIndex((t) => t.id === id);
        const record: Thing = {
          id,
          parent_id: op.parent_id ?? null,
          project_id: op.project_id ?? null,
          name: op.name,
          category: op.category,
          model: op.model ?? null,
          serial_number: op.serial_number ?? null,
          purchase_date: op.purchase_date ?? null,
          purchase_location: op.purchase_location ?? null,
          cost_cents: op.cost_cents ?? null,
          estimated_value_cents: op.estimated_value_cents ?? null,
          expected_life_months: op.expected_life_months ?? null,
          warranty_until: op.warranty_until ?? null,
          receipt_meta: op.receipt_meta ?? null,
          attributes: op.attributes ?? {},
          client_id: this.clientId,
          created_at: idx >= 0 ? full.things[idx].created_at : now,
          updated_at: now,
          is_deleted: false,
          sync_status: 'pending',
        };
        if (idx >= 0) full.things[idx] = record;
        else full.things.push(record);
        appliedCount++;
      } else if (op.op === 'update_thing') {
        const idx = full.things.findIndex((t) => t.id === op.id);
        if (idx >= 0) {
          full.things[idx] = {
            ...full.things[idx],
            ...op.patch,
            updated_at: now,
            sync_status: 'pending',
            client_id: this.clientId,
          };
          appliedCount++;
        }
      } else if (op.op === 'complete_trigger') {
        const idx = full.triggers.findIndex((t) => t.id === op.trigger_id);
        if (idx >= 0) {
          const trig = full.triggers[idx];
          const occurredAt = op.occurred_at ?? now;
          full.logs.push({
            id: crypto.randomUUID(),
            thing_id: trig.thing_id,
            trigger_id: trig.id,
            log_type: trig.mode === 'check_in' ? 'odometer' : 'maintenance',
            occurred_at: occurredAt,
            metric_name: trig.interval_metric_name,
            metric_value: op.metric_value ?? null,
            metric_unit: trig.interval_metric_name === 'odometer_miles' ? 'miles' : null,
            cost_cents: op.cost_cents ?? null,
            provider: op.provider ?? null,
            summary: op.summary ?? `Completed: ${trig.what}`,
            details: {},
            client_id: this.clientId,
            created_at: now,
            updated_at: now,
            is_deleted: false,
            sync_status: 'pending',
          });
          full.triggers[idx] = {
            ...trig,
            status: trig.mode === 'one_time' ? 'completed' : trig.status,
            last_completed_at: occurredAt,
            last_completed_metric_value:
              op.metric_value !== undefined
                ? op.metric_value
                : trig.last_completed_metric_value,
            updated_at: now,
            sync_status: 'pending',
            client_id: this.clientId,
          };
          appliedCount++;
        }
      } else if (op.op === 'soft_delete_thing') {
        const idx = full.things.findIndex((t) => t.id === op.id);
        if (idx >= 0) {
          full.things[idx] = {
            ...full.things[idx],
            is_deleted: true,
            updated_at: now,
            sync_status: 'pending',
            client_id: this.clientId,
          };
          appliedCount++;
        }
      } else if (op.op === 'soft_delete_trigger') {
        const idx = full.triggers.findIndex((t) => t.id === op.id);
        if (idx >= 0) {
          full.triggers[idx] = {
            ...full.triggers[idx],
            is_deleted: true,
            updated_at: now,
            sync_status: 'pending',
            client_id: this.clientId,
          };
          appliedCount++;
        }
      } else if (op.op === 'soft_delete_log') {
        const idx = full.logs.findIndex((l) => l.id === op.id);
        if (idx >= 0) {
          full.logs[idx] = {
            ...full.logs[idx],
            is_deleted: true,
            updated_at: now,
            sync_status: 'pending',
            client_id: this.clientId,
          };
          appliedCount++;
        }
      }
    }

    this.saveDataset(full);
    return { status: 'applied' as const, evaluation, applied_count: appliedCount };
  }
}
