import { getLatestMetricLog } from './evaluator.ts';
import type {
  IntakePatch,
  PatchDiffEntry,
  PatchEvaluationResult,
  TrackerDataset,
} from './types';

const MAX_NORMAL_ODOMETER_JUMP = 25_000;

/**
 * Deterministic lightweight FNV-1a hash for two-phase confirmation tokens
 * (works identically in Browser and Node without async WebCrypto requirements).
 */
export function computeConfirmHash(patch: IntakePatch): string {
  const canonical = JSON.stringify({
    source: patch.source ?? '',
    operations: patch.operations,
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `cfm_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function containsBinaryImageField(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const key = k.toLowerCase();
    if (
      key.includes('image_base64') ||
      key.includes('photo_data') ||
      key.includes('raw_image')
    ) {
      return true;
    }
    if (typeof v === 'string' && v.startsWith('data:image/')) {
      return true;
    }
    if (typeof v === 'object' && v !== null && containsBinaryImageField(v)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an ephemeral JSON patch from Gemini or user intake and determines
 * whether it can auto-apply (safe routine log append) or requires explicit confirmation.
 */
export function evaluateIntakePatch(
  patch: IntakePatch,
  dataset: TrackerDataset
): PatchEvaluationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const diffs: PatchDiffEntry[] = [];
  let requiresConfirmation = false;

  if (!patch || !Array.isArray(patch.operations) || patch.operations.length === 0) {
    return {
      valid: false,
      errors: ['Patch must contain a non-empty operations array.'],
      warnings: [],
      requires_confirmation: false,
      confirm_hash: '',
      diffs: [],
    };
  }

  if (containsBinaryImageField(patch)) {
    errors.push(
      'Raw image data is not allowed in intake patches. Extract structured fields only.'
    );
  }

  const thingMap = new Map(
    dataset.things.filter((t) => !t.is_deleted).map((t) => [t.id, t])
  );
  const triggerMap = new Map(
    dataset.triggers.filter((t) => !t.is_deleted).map((t) => [t.id, t])
  );
  const logMap = new Map(
    dataset.logs.filter((l) => !l.is_deleted).map((l) => [l.id, l])
  );

  for (const op of patch.operations) {
    if (op.op === 'append_log') {
      const thing = thingMap.get(op.thing_id);
      if (!thing) {
        errors.push(`append_log: unknown thing_id "${op.thing_id}"`);
        continue;
      }

      let opConfirm = false;
      let reason: string | undefined;

      if (op.metric_name === 'odometer_miles' && typeof op.metric_value === 'number') {
        const latest = getLatestMetricLog(dataset.logs, thing, 'odometer_miles');
        if (latest && latest.metric_value !== null) {
          const delta = op.metric_value - latest.metric_value;
          if (delta < 0) {
            opConfirm = true;
            reason = `Odometer decreased from ${latest.metric_value.toLocaleString()} to ${op.metric_value.toLocaleString()}`;
            warnings.push(reason);
          } else if (delta > MAX_NORMAL_ODOMETER_JUMP) {
            opConfirm = true;
            reason = `Unusually large odometer jump (+${delta.toLocaleString()} miles since ${latest.metric_value.toLocaleString()})`;
            warnings.push(reason);
          }
        }
      }

      if (opConfirm) requiresConfirmation = true;
      diffs.push({
        op: op.op,
        target: thing.name,
        summary: `Append ${op.log_type} log: "${op.summary}"${
          op.metric_value !== undefined && op.metric_value !== null
            ? ` (${op.metric_value.toLocaleString()} ${op.metric_unit ?? ''})`.trim()
            : ''
        }`,
        requires_confirmation: opConfirm,
        reason,
      });
      continue;
    }

    if (op.op === 'complete_trigger') {
      const trigger = triggerMap.get(op.trigger_id);
      if (!trigger) {
        errors.push(`complete_trigger: unknown trigger_id "${op.trigger_id}"`);
        continue;
      }
      const thing = thingMap.get(trigger.thing_id);
      diffs.push({
        op: op.op,
        target: `${trigger.what} (${thing?.name ?? trigger.thing_id})`,
        summary: `Mark trigger completed${
          op.metric_value !== undefined && op.metric_value !== null
            ? ` at ${op.metric_value.toLocaleString()}`
            : ''
        }`,
        requires_confirmation: false,
      });
      continue;
    }

    if (op.op === 'upsert_thing') {
      const existing = op.id ? thingMap.get(op.id) : undefined;
      const opConfirm = Boolean(existing);
      if (opConfirm) requiresConfirmation = true;
      diffs.push({
        op: op.op,
        target: op.name,
        summary: existing
          ? `Overwrite/update baseline asset "${op.name}"`
          : `Create new asset "${op.name}" (${op.category})`,
        requires_confirmation: opConfirm,
        reason: opConfirm ? 'Modifying existing asset baseline requires confirmation' : undefined,
      });
      continue;
    }

    if (op.op === 'update_thing') {
      const existing = thingMap.get(op.id);
      if (!existing) {
        errors.push(`update_thing: unknown thing_id "${op.id}"`);
        continue;
      }
      requiresConfirmation = true;
      const changedKeys = Object.keys(op.patch).join(', ');
      diffs.push({
        op: op.op,
        target: existing.name,
        summary: `Update baseline fields on "${existing.name}": ${changedKeys}`,
        requires_confirmation: true,
        reason: 'Baseline asset metadata changes require confirmation',
      });
      continue;
    }

    if (op.op === 'soft_delete_thing') {
      const existing = thingMap.get(op.id);
      if (!existing) {
        errors.push(`soft_delete_thing: unknown thing_id "${op.id}"`);
        continue;
      }
      requiresConfirmation = true;
      diffs.push({
        op: op.op,
        target: existing.name,
        summary: `Soft-delete asset "${existing.name}"`,
        requires_confirmation: true,
        reason: 'Destructive action requires confirmation',
      });
      continue;
    }

    if (op.op === 'soft_delete_trigger') {
      const existing = triggerMap.get(op.id);
      if (!existing) {
        errors.push(`soft_delete_trigger: unknown trigger_id "${op.id}"`);
        continue;
      }
      requiresConfirmation = true;
      diffs.push({
        op: op.op,
        target: existing.what,
        summary: `Soft-delete trigger "${existing.what}"`,
        requires_confirmation: true,
        reason: 'Destructive action requires confirmation',
      });
      continue;
    }

    if (op.op === 'soft_delete_log') {
      const existing = logMap.get(op.id);
      if (!existing) {
        errors.push(`soft_delete_log: unknown log_id "${op.id}"`);
        continue;
      }
      requiresConfirmation = true;
      diffs.push({
        op: op.op,
        target: existing.summary,
        summary: `Soft-void log "${existing.summary}"`,
        requires_confirmation: true,
        reason: 'Voiding historical telemetry requires confirmation',
      });
      continue;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requires_confirmation: requiresConfirmation,
    confirm_hash: computeConfirmHash(patch),
    diffs,
  };
}
