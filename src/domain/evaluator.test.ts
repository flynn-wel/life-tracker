import { describe, expect, it } from 'vitest';
import { evaluateTriggers } from './evaluator';
import { buildWidgetSummary } from './widgetSummary';
import type { MaintenanceLog, Thing, TrackerDataset, Trigger } from './types';

function makeMeta(id: string) {
  return {
    id,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    is_deleted: false,
    sync_status: 'pending' as const,
    client_id: 'test-pc',
  };
}

function makeCarDataset(): {
  car: Thing;
  battery: Thing;
  heater: Thing;
  dataset: TrackerDataset;
} {
  const car: Thing = {
    ...makeMeta('thing-car'),
    parent_id: null,
    project_id: null,
    name: '2020 Subaru Outback',
    category: 'vehicle',
    model: 'Outback',
    serial_number: null,
    purchase_date: '2020-06-01',
    purchase_location: 'Dealer',
    cost_cents: 3000000,
    estimated_value_cents: 2000000,
    expected_life_months: 180,
    warranty_until: null,
    receipt_meta: null,
    attributes: {},
  };

  const battery: Thing = {
    ...makeMeta('thing-battery'),
    parent_id: car.id,
    project_id: null,
    name: 'Car Battery',
    category: 'component',
    model: 'Group 25 AGM',
    serial_number: null,
    purchase_date: '2023-06-01',
    purchase_location: 'Costco',
    cost_cents: 17999,
    estimated_value_cents: null,
    expected_life_months: 48,
    warranty_until: '2026-06-01',
    receipt_meta: null,
    attributes: {},
  };

  const heater: Thing = {
    ...makeMeta('thing-heater'),
    parent_id: null,
    project_id: null,
    name: 'Home Heater',
    category: 'appliance',
    model: 'Trane XV80',
    serial_number: null,
    purchase_date: '2019-10-01',
    purchase_location: 'HVAC Co',
    cost_cents: 400000,
    estimated_value_cents: null,
    expected_life_months: 180,
    warranty_until: null,
    receipt_meta: null,
    attributes: {},
  };

  const odometerLog: MaintenanceLog = {
    ...makeMeta('log-odo-1'),
    thing_id: car.id,
    trigger_id: null,
    log_type: 'odometer',
    occurred_at: '2026-08-01T12:00:00.000Z',
    metric_name: 'odometer_miles',
    metric_value: 64200,
    metric_unit: 'miles',
    cost_cents: null,
    provider: null,
    summary: 'Odometer reading',
    details: {},
  };

  const checkInTrigger: Trigger = {
    ...makeMeta('trig-odo'),
    thing_id: car.id,
    mode: 'check_in',
    who: 'Me',
    what: 'Odometer photo check-in',
    how_to: { steps: ['Snap dashboard odometer'] },
    due_at: null,
    interval_days: 30,
    interval_months: null,
    interval_metric_name: 'odometer_miles',
    interval_metric_value: null,
    reset_anchor: 'from_completion',
    baseline_at: '2026-01-01T00:00:00.000Z',
    baseline_metric_value: null,
    stale_after_days: 60,
    warn_at_life_pct: null,
    seasonal_month: null,
    status: 'active',
    last_completed_at: null,
    last_completed_metric_value: null,
  };

  const oilTrigger: Trigger = {
    ...makeMeta('trig-oil'),
    thing_id: car.id,
    mode: 'recurring',
    who: 'Me',
    what: 'Oil Change',
    how_to: { steps: ['Use 0W-20'] },
    due_at: null,
    interval_days: null,
    interval_months: 6,
    interval_metric_name: 'odometer_miles',
    interval_metric_value: 5000,
    reset_anchor: 'from_completion',
    baseline_at: '2026-06-01T00:00:00.000Z',
    baseline_metric_value: 60000,
    stale_after_days: null,
    warn_at_life_pct: null,
    seasonal_month: null,
    status: 'active',
    last_completed_at: null,
    last_completed_metric_value: null,
  };

  const rotationTrigger: Trigger = {
    ...makeMeta('trig-rot'),
    thing_id: car.id,
    mode: 'recurring',
    who: 'Discount Tire',
    what: 'Tire Rotation',
    how_to: { steps: ['Rotate tires'] },
    due_at: null,
    interval_days: null,
    interval_months: null,
    interval_metric_name: 'odometer_miles',
    interval_metric_value: 6000,
    reset_anchor: 'from_completion',
    baseline_at: null,
    baseline_metric_value: 60000,
    stale_after_days: null,
    warn_at_life_pct: null,
    seasonal_month: null,
    status: 'active',
    last_completed_at: null,
    last_completed_metric_value: null,
  };

  const batteryWatchlist: Trigger = {
    ...makeMeta('trig-batt'),
    thing_id: battery.id,
    mode: 'watchlist',
    who: 'Me',
    what: 'Test car battery',
    how_to: { steps: ['Load test at AutoZone'] },
    due_at: null,
    interval_days: null,
    interval_months: null,
    interval_metric_name: null,
    interval_metric_value: null,
    reset_anchor: 'from_completion',
    baseline_at: null,
    baseline_metric_value: null,
    stale_after_days: null,
    warn_at_life_pct: 80,
    seasonal_month: null,
    status: 'active',
    last_completed_at: null,
    last_completed_metric_value: null,
  };

  const heaterSeasonal: Trigger = {
    ...makeMeta('trig-heat'),
    thing_id: heater.id,
    mode: 'watchlist',
    who: 'Me',
    what: 'Pre-winter heater check',
    how_to: { steps: ['Swap filter'] },
    due_at: null,
    interval_days: null,
    interval_months: null,
    interval_metric_name: null,
    interval_metric_value: null,
    reset_anchor: 'from_completion',
    baseline_at: null,
    baseline_metric_value: null,
    stale_after_days: null,
    warn_at_life_pct: null,
    seasonal_month: 10,
    status: 'active',
    last_completed_at: null,
    last_completed_metric_value: null,
  };

  return {
    car,
    battery,
    heater,
    dataset: {
      things: [car, battery, heater],
      triggers: [
        checkInTrigger,
        oilTrigger,
        rotationTrigger,
        batteryWatchlist,
        heaterSeasonal,
      ],
      logs: [odometerLog],
    },
  };
}

describe('evaluateTriggers', () => {
  it('flags >60d stale odometer check-in and calculates remaining miles for oil & tire rotation', () => {
    const { dataset } = makeCarDataset();
    // 2026-10-15 is 75 days after 2026-08-01 (>60 days stale)
    const prompts = evaluateTriggers(dataset, { asOf: '2026-10-15T12:00:00.000Z' });

    const stale = prompts.find((p) => p.trigger_id === 'trig-odo');
    expect(stale).toBeDefined();
    expect(stale?.severity).toBe('stale');
    expect(stale?.days_since_last_log).toBe(75);
    expect(stale?.linked_usage_summaries).toHaveLength(2);

    const oil = stale?.linked_usage_summaries?.find((s) => s.trigger_id === 'trig-oil');
    const rot = stale?.linked_usage_summaries?.find((s) => s.trigger_id === 'trig-rot');
    expect(oil?.remaining_metric).toBe(800); // 65000 - 64200
    expect(rot?.remaining_metric).toBe(1800); // 66000 - 64200
  });

  it('triggers 80% expected lifespan watchlist alert for car battery and seasonal alert in October', () => {
    const { dataset } = makeCarDataset();
    // Purchased 2023-06-01, 48-month life => ~40.5 months elapsed by 2026-10-15 (~84%)
    const prompts = evaluateTriggers(dataset, { asOf: '2026-10-15T12:00:00.000Z' });

    const batt = prompts.find((p) => p.trigger_id === 'trig-batt');
    expect(batt).toBeDefined();
    expect(batt?.severity).toBe('watchlist');
    expect(batt?.life_pct).toBeGreaterThanOrEqual(80);

    const heat = prompts.find((p) => p.trigger_id === 'trig-heat');
    expect(heat).toBeDefined();
    expect(heat?.severity).toBe('watchlist');
  });

  it('stays completely quiet when nothing is due, stale, or on watchlist', () => {
    const { dataset } = makeCarDataset();
    // Evaluate 10 days after odometer reading, in August (not Oct), and set battery purchase recent
    dataset.things[1].purchase_date = '2026-01-01';
    const prompts = evaluateTriggers(dataset, {
      asOf: '2026-08-11T12:00:00.000Z',
      includeUpcoming: false,
    });
    expect(prompts).toHaveLength(0);
  });

  it('builds a compact widget-summary.json payload from evaluated prompts', () => {
    const { dataset } = makeCarDataset();
    const prompts = evaluateTriggers(dataset, { asOf: '2026-10-15T12:00:00.000Z' });
    const summary = buildWidgetSummary(prompts, '2026-10-15T12:00:00.000Z');
    expect(summary.urgent_count).toBeGreaterThanOrEqual(1);
    expect(summary.top_items.length).toBeGreaterThan(0);
    expect(summary.status_line).toContain('due now');
  });
});
