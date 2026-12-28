import { describe, expect, it } from 'vitest';
import {
  mergeByUpdatedAt,
  parseJsonlLogs,
  serializeLogsToJsonlFiles,
} from './driveFormat';
import { evaluateIntakePatch } from './intake';
import type { MaintenanceLog, Thing, TrackerDataset } from './types';

function makeBaseDataset(): TrackerDataset {
  const car: Thing = {
    id: 'car-1',
    parent_id: null,
    project_id: null,
    name: '2020 Subaru Outback',
    category: 'vehicle',
    model: 'Outback',
    serial_number: null,
    purchase_date: '2020-06-01',
    purchase_location: 'Dealer',
    cost_cents: 3000000,
    estimated_value_cents: null,
    expected_life_months: 180,
    warranty_until: null,
    receipt_meta: null,
    attributes: {},
    client_id: 'pc-1',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    is_deleted: false,
    sync_status: 'synced',
  };

  const log: MaintenanceLog = {
    id: 'log-1',
    thing_id: 'car-1',
    trigger_id: null,
    log_type: 'odometer',
    occurred_at: '2026-09-01T00:00:00.000Z',
    metric_name: 'odometer_miles',
    metric_value: 64000,
    metric_unit: 'miles',
    cost_cents: null,
    provider: null,
    summary: 'Odometer reading',
    details: {},
    client_id: 'pc-1',
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
    is_deleted: false,
    sync_status: 'synced',
  };

  return { things: [car], triggers: [], logs: [log] };
}

describe('evaluateIntakePatch', () => {
  it('auto-allows valid routine odometer log without confirmation', () => {
    const dataset = makeBaseDataset();
    const res = evaluateIntakePatch(
      {
        source: 'gemini',
        operations: [
          {
            op: 'append_log',
            thing_id: 'car-1',
            log_type: 'odometer',
            metric_name: 'odometer_miles',
            metric_value: 65100,
            metric_unit: 'miles',
            summary: 'Monthly check-in',
          },
        ],
      },
      dataset
    );
    expect(res.valid).toBe(true);
    expect(res.requires_confirmation).toBe(false);
    expect(res.warnings).toHaveLength(0);
  });

  it('requires confirmation on odometer typo jump or decrease', () => {
    const dataset = makeBaseDataset();
    const res = evaluateIntakePatch(
      {
        source: 'gemini',
        operations: [
          {
            op: 'append_log',
            thing_id: 'car-1',
            log_type: 'odometer',
            metric_name: 'odometer_miles',
            metric_value: 165000,
            metric_unit: 'miles',
            summary: 'Typo reading',
          },
        ],
      },
      dataset
    );
    expect(res.valid).toBe(true);
    expect(res.requires_confirmation).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.confirm_hash).toMatch(/^cfm_/);
  });

  it('rejects raw image data URIs in intake patches', () => {
    const dataset = makeBaseDataset();
    const res = evaluateIntakePatch(
      {
        source: 'gemini',
        operations: [
          {
            op: 'append_log',
            thing_id: 'car-1',
            log_type: 'note',
            summary: 'Bad payload',
            details: { photo: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' },
          },
        ],
      },
      dataset
    );
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain('Raw image data');
  });
});

describe('Option 1 Drive JSONL format & merge', () => {
  it('partitions logs by year and device client_id and round-trips cleanly', () => {
    const dataset = makeBaseDataset();
    const phoneLog: MaintenanceLog = {
      ...dataset.logs[0],
      id: 'log-2',
      client_id: 'phone-abc',
      occurred_at: '2026-10-01T00:00:00.000Z',
      metric_value: 65200,
    };

    const files = serializeLogsToJsonlFiles([...dataset.logs, phoneLog]);
    expect(Object.keys(files).sort()).toEqual(['2026-pc-1.jsonl', '2026-phone-abc.jsonl']);

    const reparsed = [
      ...parseJsonlLogs(files['2026-pc-1.jsonl']),
      ...parseJsonlLogs(files['2026-phone-abc.jsonl']),
    ];
    expect(reparsed).toHaveLength(2);

    const merged = mergeByUpdatedAt(dataset.logs, reparsed);
    expect(merged).toHaveLength(2);
  });
});
