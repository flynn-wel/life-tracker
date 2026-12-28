import React, { useState } from 'react';
import {
  Box,
  Calendar,
  MapPin,
  Plus,
  PlusCircle,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  MaintenanceLog,
  Thing,
  ThingCategory,
  Trigger,
  TriggerMode,
} from '../domain/types';
import { trackerRepository } from '../TrackerRepository';

interface ThingsViewProps {
  things: Thing[];
  triggers: Trigger[];
  logs: MaintenanceLog[];
  onRefresh: () => Promise<void>;
}

const CATEGORIES: ThingCategory[] = [
  'vehicle',
  'component',
  'appliance',
  'space',
  'project',
  'other',
];

function formatMoney(cents: number | null): string {
  if (cents === null) return '—';
  return `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function calcLifePct(thing: Thing): number | null {
  if (!thing.purchase_date || !thing.expected_life_months || thing.expected_life_months <= 0) {
    return null;
  }
  const elapsedMs = Date.now() - Date.parse(thing.purchase_date);
  const elapsedMonths = elapsedMs / (86_400_000 * 30.4375);
  return Math.max(0, Math.round((elapsedMonths / thing.expected_life_months) * 100));
}

export function ThingsView({ things, triggers, logs, onRefresh }: ThingsViewProps) {
  const [showAddThing, setShowAddThing] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ThingCategory>('vehicle');
  const [parentId, setParentId] = useState('');
  const [model, setModel] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchaseLocation, setPurchaseLocation] = useState('');
  const [costDollars, setCostDollars] = useState('');
  const [expectedLifeMonths, setExpectedLifeMonths] = useState('');
  const [warrantyUntil, setWarrantyUntil] = useState('');

  // Quick trigger modal/inline state
  const [addingTriggerFor, setAddingTriggerFor] = useState<string | null>(null);
  const [trigMode, setTrigMode] = useState<TriggerMode>('recurring');
  const [trigWho, setTrigWho] = useState('Me');
  const [trigWhat, setTrigWhat] = useState('');
  const [trigSteps, setTrigSteps] = useState('');
  const [trigIntervalDays, setTrigIntervalDays] = useState('');
  const [trigIntervalMiles, setTrigIntervalMiles] = useState('');
  const [trigStaleDays, setTrigStaleDays] = useState('60');
  const [trigWarnPct, setTrigWarnPct] = useState('80');
  const [trigDueAt, setTrigDueAt] = useState('');

  const handleCreateThing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await trackerRepository.createThing({
      name,
      category,
      parent_id: parentId || null,
      model: model || null,
      purchase_date: purchaseDate || null,
      purchase_location: purchaseLocation || null,
      cost_cents: costDollars ? Math.round(Number(costDollars) * 100) : null,
      expected_life_months: expectedLifeMonths ? Number(expectedLifeMonths) : null,
      warranty_until: warrantyUntil || null,
    });
    setName('');
    setModel('');
    setPurchaseDate('');
    setPurchaseLocation('');
    setCostDollars('');
    setExpectedLifeMonths('');
    setWarrantyUntil('');
    setParentId('');
    setShowAddThing(false);
    await onRefresh();
  };

  const handleCreateTrigger = async (e: React.FormEvent, thingId: string) => {
    e.preventDefault();
    if (!trigWhat.trim()) return;

    const steps = trigSteps
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    await trackerRepository.createTrigger({
      thing_id: thingId,
      mode: trigMode,
      who: trigWho.trim() || 'Me',
      what: trigWhat.trim(),
      how_to: { steps },
      due_at: trigMode === 'one_time' && trigDueAt ? trigDueAt : null,
      interval_days:
        (trigMode === 'recurring' || trigMode === 'check_in') && trigIntervalDays
          ? Number(trigIntervalDays)
          : null,
      interval_metric_name:
        trigIntervalMiles || trigMode === 'check_in' ? 'odometer_miles' : null,
      interval_metric_value:
        trigMode === 'recurring' && trigIntervalMiles ? Number(trigIntervalMiles) : null,
      stale_after_days:
        trigMode === 'check_in' && trigStaleDays ? Number(trigStaleDays) : null,
      warn_at_life_pct:
        trigMode === 'watchlist' && trigWarnPct ? Number(trigWarnPct) : null,
    });

    setAddingTriggerFor(null);
    setTrigWhat('');
    setTrigSteps('');
    setTrigIntervalDays('');
    setTrigIntervalMiles('');
    setTrigDueAt('');
    await onRefresh();
  };

  const handleSoftDelete = async (id: string, thingName: string) => {
    if (!window.confirm(`Soft-delete "${thingName}"? (It stays recoverable in backups)`)) {
      return;
    }
    await trackerRepository.softDeleteThing(id);
    await onRefresh();
  };

  const thingIds = new Set(things.map((t) => t.id));
  const rootThings = things.filter((t) => !t.parent_id || !thingIds.has(t.parent_id));
  const childrenByParent = new Map<string, Thing[]>();
  for (const t of things) {
    if (t.parent_id && thingIds.has(t.parent_id)) {
      const list = childrenByParent.get(t.parent_id) ?? [];
      list.push(t);
      childrenByParent.set(t.parent_id, list);
    }
  }

  const renderThingCard = (thing: Thing, isNested = false) => {
    const thingTriggers = triggers.filter((t) => t.thing_id === thing.id);
    const thingLogs = logs.filter((l) => l.thing_id === thing.id);
    const lifePct = calcLifePct(thing);
    const children = childrenByParent.get(thing.id) ?? [];

    return (
      <div
        key={thing.id}
        className={
          isNested
            ? 'rounded-xl border border-slate-800/90 bg-slate-950/80 p-3.5 space-y-2.5'
            : 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3'
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className={isNested ? 'text-sm font-semibold text-white' : 'text-base font-semibold text-white'}>
                {thing.name}
              </h3>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 capitalize">
                {thing.category}
              </span>
            </div>
            {thing.model && (
              <div className="text-xs text-slate-400 mt-0.5">Model: {thing.model}</div>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setAddingTriggerFor(addingTriggerFor === thing.id ? null : thing.id)
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              <PlusCircle className="w-3.5 h-3.5 text-indigo-400" />
              Trigger
            </button>
            <button
              type="button"
              onClick={() => handleSoftDelete(thing.id, thing.name)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800"
              title="Soft delete"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-400">
          {thing.purchase_date && (
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" />
              Bought {thing.purchase_date}
            </span>
          )}
          {thing.purchase_location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              {thing.purchase_location}
            </span>
          )}
          {thing.cost_cents !== null && (
            <span>Cost: {formatMoney(thing.cost_cents)}</span>
          )}
          {thing.warranty_until && (
            <span className="inline-flex items-center gap-1 text-emerald-300/90">
              <ShieldCheck className="w-3.5 h-3.5" />
              Warranty until {thing.warranty_until}
            </span>
          )}
          <span>
            {thingTriggers.length} trigger{thingTriggers.length === 1 ? '' : 's'} •{' '}
            {thingLogs.length} log{thingLogs.length === 1 ? '' : 's'}
          </span>
        </div>

        {lifePct !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-slate-400">
              <span>Expected lifespan ({thing.expected_life_months} mo)</span>
              <span className={lifePct >= 80 ? 'text-amber-300 font-semibold' : ''}>
                {lifePct}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  lifePct >= 80 ? 'bg-amber-400' : 'bg-indigo-500'
                }`}
                style={{ width: `${Math.min(100, lifePct)}%` }}
              />
            </div>
          </div>
        )}

        {thingTriggers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {thingTriggers.map((tr) => (
              <span
                key={tr.id}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300"
              >
                <Wrench className="w-3 h-3 text-indigo-400" />
                <span className="text-slate-500 uppercase text-[10px]">
                  {tr.mode.replace('_', ' ')}:
                </span>{' '}
                {tr.what}
              </span>
            ))}
          </div>
        )}

        {addingTriggerFor === thing.id && (
          <form
            onSubmit={(e) => handleCreateTrigger(e, thing.id)}
            className="mt-2 pt-3 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
          >
            <select
              value={trigMode}
              onChange={(e) => setTrigMode(e.target.value as TriggerMode)}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="recurring">Recurring (time / mileage)</option>
              <option value="check_in">Check-In (stale data nudge)</option>
              <option value="watchlist">Watchlist (lifespan %)</option>
              <option value="one_time">One-Time</option>
            </select>
            <input
              type="text"
              value={trigWho}
              onChange={(e) => setTrigWho(e.target.value)}
              placeholder="Who (e.g. Me, Discount Tire)"
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              required
              value={trigWhat}
              onChange={(e) => setTrigWhat(e.target.value)}
              placeholder="What needs to be done"
              className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            {trigMode === 'one_time' && (
              <input
                type="date"
                value={trigDueAt}
                onChange={(e) => setTrigDueAt(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            {(trigMode === 'recurring' || trigMode === 'check_in') && (
              <input
                type="number"
                value={trigIntervalDays}
                onChange={(e) => setTrigIntervalDays(e.target.value)}
                placeholder="Interval days (e.g. 30 or 180)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            {trigMode === 'recurring' && (
              <input
                type="number"
                value={trigIntervalMiles}
                onChange={(e) => setTrigIntervalMiles(e.target.value)}
                placeholder="Interval miles (e.g. 5000)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            {trigMode === 'check_in' && (
              <input
                type="number"
                value={trigStaleDays}
                onChange={(e) => setTrigStaleDays(e.target.value)}
                placeholder="Stale after days (default 60)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            {trigMode === 'watchlist' && (
              <input
                type="number"
                value={trigWarnPct}
                onChange={(e) => setTrigWarnPct(e.target.value)}
                placeholder="Warn at life % (default 80)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            <textarea
              rows={2}
              value={trigSteps}
              onChange={(e) => setTrigSteps(e.target.value)}
              placeholder="How-to steps (one per line)"
              className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddingTriggerFor(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-xs font-semibold text-white"
              >
                Save Trigger
              </button>
            </div>
          </form>
        )}

        {children.length > 0 && (
          <div className="pt-2 pl-3 border-l-2 border-indigo-500/30 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Nested Components ({children.length})
            </div>
            {children.map((child) => renderThingCard(child, true))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Box className="w-5 h-5 text-indigo-400" />
            Things & Assets
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Track vehicles, parts, appliances, spaces, warranties, and expected lifespans.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddThing(!showAddThing)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition"
        >
          <Plus className="w-4 h-4" />
          Add Thing
        </button>
      </div>

      {showAddThing && (
        <form
          onSubmit={handleCreateThing}
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name (e.g. 2020 Outback, Car Battery, Furnace)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ThingCategory)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                Category: {c}
              </option>
            ))}
          </select>
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          >
            <option value="">Parent Thing (optional)</option>
            {things.map((t) => (
              <option key={t.id} value={t.id}>
                Under: {t.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Model / Part # (optional)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <input
            type="date"
            value={purchaseDate}
            onChange={(e) => setPurchaseDate(e.target.value)}
            title="Purchase Date"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            value={purchaseLocation}
            onChange={(e) => setPurchaseLocation(e.target.value)}
            placeholder="Where bought (e.g. Costco)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <input
            type="number"
            step="0.01"
            value={costDollars}
            onChange={(e) => setCostDollars(e.target.value)}
            placeholder="Cost in $ (optional)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <input
            type="number"
            value={expectedLifeMonths}
            onChange={(e) => setExpectedLifeMonths(e.target.value)}
            placeholder="Expected life in months (e.g. 48)"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <input
            type="date"
            value={warrantyUntil}
            onChange={(e) => setWarrantyUntil(e.target.value)}
            title="Warranty Until"
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddThing(false)}
              className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              Save Thing
            </button>
          </div>
        </form>
      )}

      {things.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          No items yet. Click <strong>Add Thing</strong> above or load demo data from the Alerts tab.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {rootThings.map((thing) => renderThingCard(thing, false))}
        </div>
      )}
    </div>
  );
}
