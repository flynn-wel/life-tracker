/**
 * Quiet background evaluator for Windows Task Scheduler, cron, systemd, or GCP e2-micro.
 * Emits NOTHING (exit 0) when no prompts are due or stale.
 *
 * Usage:
 *   node tools/evaluate.ts --dir "G:\My Drive\LifeTracker" [--format text|json] [--as-of 2026-12-27] [--notify-url https://ntfy.sh/your-topic]
 */
import fs from 'node:fs';
import path from 'node:path';
import { evaluateTriggers } from '../src/domain/evaluator.ts';
import { buildWidgetSummary } from '../src/domain/widgetSummary.ts';
import { DriveFolderStore } from './drive-store.ts';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const dataDir = getArg('--dir') ?? process.env.LIFE_TRACKER_DIR ?? './LifeTracker';
const format = getArg('--format') ?? 'text';
const asOf = getArg('--as-of');
const notifyUrl = getArg('--notify-url') ?? process.env.LIFE_TRACKER_NOTIFY_URL;
const includeUpcoming = process.argv.includes('--include-upcoming');

const store = new DriveFolderStore(dataDir, 'bg-evaluator');
const dataset = store.loadDataset(false);
const prompts = evaluateTriggers(dataset, {
  asOf,
  includeUpcoming,
});

// Always refresh widget-summary.json in the LifeTracker folder for phone widgets
const widgetSummary = buildWidgetSummary(prompts);
fs.writeFileSync(
  path.resolve(dataDir, 'widget-summary.json'),
  JSON.stringify(widgetSummary, null, 2),
  'utf8'
);

// Quiet by default: stay completely silent when nothing needs attention
if (prompts.length === 0) {
  process.exit(0);
}

const output =
  format === 'json'
    ? JSON.stringify(prompts, null, 2)
    : prompts
        .map(
          (p) =>
            `[${p.severity.toUpperCase()}] ${p.headline}\n  Who: ${p.who}\n  Why: ${p.reason}${
              p.how_to.steps.length > 0
                ? `\n  How-to:\n    - ${p.how_to.steps.join('\n    - ')}`
                : ''
            }`
        )
        .join('\n\n');

console.log(output);

if (notifyUrl) {
  await fetch(notifyUrl, {
    method: 'POST',
    headers: {
      Title: `LifeTracker: ${prompts.length} item${prompts.length === 1 ? '' : 's'} need attention`,
      'Content-Type': 'text/plain',
    },
    body: output,
  });
}
