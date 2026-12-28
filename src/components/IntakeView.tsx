import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, Sparkles } from 'lucide-react';
import type { IntakePatch, PatchEvaluationResult, Thing } from '../domain/types';
import { trackerRepository } from '../TrackerRepository';

interface IntakeViewProps {
  things: Thing[];
  onRefresh: () => Promise<void>;
}

export function IntakeView({ things, onRefresh }: IntakeViewProps) {
  const [jsonInput, setJsonInput] = useState('');
  const [preview, setPreview] = useState<PatchEvaluationResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const firstVehicle = things.find((t) => t.category === 'vehicle') ?? things[0];

  const loadSample = (kind: 'odometer' | 'anomaly' | 'receipt') => {
    setStatusMsg(null);
    setErrorMsg(null);
    setPreview(null);

    if (!firstVehicle) {
      setErrorMsg('Load demo data or create a Thing first so sample patches have a target ID.');
      return;
    }

    let sample: IntakePatch;
    if (kind === 'odometer') {
      sample = {
        source: 'gemini_odometer_photo',
        operations: [
          {
            op: 'append_log',
            thing_id: firstVehicle.id,
            log_type: 'odometer',
            metric_name: 'odometer_miles',
            metric_value: 65150,
            metric_unit: 'miles',
            summary: 'Odometer photo extracted by Gemini (photo discarded)',
          },
        ],
      };
    } else if (kind === 'anomaly') {
      sample = {
        source: 'gemini_odometer_photo_typo',
        operations: [
          {
            op: 'append_log',
            thing_id: firstVehicle.id,
            log_type: 'odometer',
            metric_name: 'odometer_miles',
            metric_value: 165150,
            metric_unit: 'miles',
            summary: 'Possible typo odometer reading (+100k jump)',
          },
        ],
      };
    } else {
      sample = {
        source: 'gemini_receipt_extract',
        operations: [
          {
            op: 'update_thing',
            id: firstVehicle.id,
            patch: {
              purchase_location: 'Costco / Updated via Receipt',
              receipt_meta: { vendor: 'Costco', receipt_number: 'REC-99102' },
            },
          },
        ],
      };
    }
    setJsonInput(JSON.stringify(sample, null, 2));
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const parsed = JSON.parse(jsonInput) as IntakePatch;
      const result = await trackerRepository.previewIntakePatch(parsed);
      setPreview(result);
    } catch (err) {
      setPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleApply = async (withConfirm: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(jsonInput) as IntakePatch;
      if (withConfirm && preview?.confirm_hash) {
        parsed.confirm_hash = preview.confirm_hash;
      }
      const res = await trackerRepository.applyIntakePatch(parsed);
      setPreview(res.evaluation);
      if (res.status === 'applied') {
        setStatusMsg(`Applied ${res.applied_count} operation(s) safely.`);
        await onRefresh();
      } else if (res.status === 'confirmation_required') {
        setErrorMsg('Confirmation required before applying baseline/anomalous changes.');
      } else {
        setErrorMsg(res.evaluation.errors.join(' '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply patch');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-indigo-400" />
          Gemini Ephemeral Intake
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Paste structured JSON extracted by Gemini from an odometer or receipt photo (raw images are rejected). Routine logs apply directly; baseline edits, deletes, and mileage anomalies require confirmation.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => loadSample('odometer')}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
        >
          Sample: Valid Odometer Log
        </button>
        <button
          type="button"
          onClick={() => loadSample('anomaly')}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-amber-300"
        >
          Sample: Odometer Typo (Gate Test)
        </button>
        <button
          type="button"
          onClick={() => loadSample('receipt')}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300"
        >
          Sample: Receipt Baseline Update
        </button>
      </div>

      <form onSubmit={handlePreview} className="space-y-3">
        <textarea
          rows={10}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          placeholder='{"source": "gemini", "operations": [ ... ]}'
          className="w-full font-mono text-xs bg-slate-950 border border-slate-800 rounded-2xl p-3.5 text-slate-200 focus:outline-none focus:border-indigo-500"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={!jsonInput.trim()}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-sm font-medium text-white"
          >
            Preview Patch
          </button>
          {preview?.valid && !preview.requires_confirmation && (
            <button
              type="button"
              onClick={() => handleApply(false)}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white"
            >
              Apply Safe Patch
            </button>
          )}
          {preview?.valid && preview.requires_confirmation && (
            <button
              type="button"
              onClick={() => handleApply(true)}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-sm font-semibold text-white"
            >
              Confirm & Apply ({preview.confirm_hash})
            </button>
          )}
        </div>
      </form>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {preview && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-400">
              Patch Preview
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full font-semibold ${
                !preview.valid
                  ? 'bg-rose-500/20 text-rose-300'
                  : preview.requires_confirmation
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {!preview.valid
                ? 'Invalid'
                : preview.requires_confirmation
                  ? 'Confirmation Required'
                  : 'Safe Auto-Apply'}
            </span>
          </div>

          {preview.errors.map((err, idx) => (
            <div key={idx} className="text-xs text-rose-300">
              • {err}
            </div>
          ))}

          {preview.warnings.map((warn, idx) => (
            <div key={idx} className="text-xs text-amber-300 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              {warn}
            </div>
          ))}

          <div className="space-y-2">
            {preview.diffs.map((d, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs"
              >
                <div className="text-white font-medium">{d.summary}</div>
                <div className="text-slate-400 mt-0.5">
                  Target: {d.target} • Op: {d.op}
                  {d.reason ? ` • ${d.reason}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
