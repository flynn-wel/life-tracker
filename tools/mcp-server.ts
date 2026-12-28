/**
 * Minimal zero-dependency stdio MCP server for Gemini to query & safely patch
 * your Option 1 Google Drive LifeTracker folder.
 *
 * Usage:
 *   node tools/mcp-server.ts --dir "G:\My Drive\LifeTracker"
 *   (or set LIFE_TRACKER_DIR env var)
 */
import readline from 'node:readline';
import { evaluateTriggers } from '../src/domain/evaluator.ts';
import type { IntakePatch } from '../src/domain/types.ts';
import { DriveFolderStore } from './drive-store.ts';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const dataDir = getArg('--dir') ?? process.env.LIFE_TRACKER_DIR ?? './LifeTracker';
const store = new DriveFolderStore(dataDir, 'gemini-mcp');

const TOOLS = [
  {
    name: 'search_things',
    description:
      'Search tracked items/assets by name, category, model, or purchase location (e.g. "battery", "car", "heater").',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'get_thing_summary',
    description:
      'Get full metadata, purchase/warranty info, recent logs, and evaluated triggers for a specific thing_id.',
    inputSchema: {
      type: 'object',
      properties: { thing_id: { type: 'string' } },
      required: ['thing_id'],
    },
  },
  {
    name: 'evaluate_prompts',
    description:
      'Evaluate all active triggers and return only overdue, due, stale check-in, and watchlist prompts with who/what/how_to.',
    inputSchema: {
      type: 'object',
      properties: {
        as_of: { type: 'string', description: 'Optional ISO date for evaluation' },
        include_upcoming: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_trigger_howto',
    description: 'Get the full who, what, and how_to checklist/specs for a trigger_id.',
    inputSchema: {
      type: 'object',
      properties: { trigger_id: { type: 'string' } },
      required: ['trigger_id'],
    },
  },
  {
    name: 'apply_intake_patch',
    description:
      'Validate and apply an ephemeral JSON patch (no raw images). Returns confirmation_required + confirm_hash for baseline, delete, or anomalous mileage changes.',
    inputSchema: {
      type: 'object',
      properties: {
        patch: { type: 'object' },
      },
      required: ['patch'],
    },
  },
];

function handleToolCall(name: string, args: Record<string, unknown>) {
  if (name === 'search_things') {
    const q = String(args.query ?? '').toLowerCase();
    const { things } = store.loadDataset(false);
    return things.filter((t) =>
      [t.name, t.category, t.model ?? '', t.purchase_location ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }

  if (name === 'get_thing_summary') {
    const thingId = String(args.thing_id ?? '');
    const dataset = store.loadDataset(false);
    const thing = dataset.things.find((t) => t.id === thingId);
    if (!thing) return { error: `Thing not found: ${thingId}` };
    const logs = dataset.logs
      .filter((l) => l.thing_id === thingId)
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .slice(0, 15);
    const triggers = dataset.triggers.filter((t) => t.thing_id === thingId);
    const prompts = evaluateTriggers(dataset).filter((p) => p.thing_id === thingId);
    return { thing, triggers, recent_logs: logs, active_prompts: prompts };
  }

  if (name === 'evaluate_prompts') {
    const dataset = store.loadDataset(false);
    return evaluateTriggers(dataset, {
      asOf: args.as_of ? String(args.as_of) : undefined,
      includeUpcoming:
        args.include_upcoming !== undefined ? Boolean(args.include_upcoming) : true,
    });
  }

  if (name === 'get_trigger_howto') {
    const triggerId = String(args.trigger_id ?? '');
    const { triggers } = store.loadDataset(false);
    const trig = triggers.find((t) => t.id === triggerId);
    if (!trig) return { error: `Trigger not found: ${triggerId}` };
    return {
      trigger_id: trig.id,
      who: trig.who,
      what: trig.what,
      mode: trig.mode,
      how_to: trig.how_to,
    };
  }

  if (name === 'apply_intake_patch') {
    return store.applyIntakePatch(args.patch as IntakePatch);
  }

  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed) as {
      id?: string | number;
      method: string;
      params?: Record<string, unknown>;
    };

    if (req.method === 'initialize') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'life-tracker-drive-mcp', version: '1.0.0' },
          },
        }) + '\n'
      );
      return;
    }

    if (req.method === 'tools/list') {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } }) + '\n'
      );
      return;
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const result = handleToolCall(
        String(params.name ?? ''),
        (params.arguments as Record<string, unknown>) ?? {}
      );
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        }) + '\n'
      );
      return;
    }

    if (req.id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        }) + '\n'
      );
    }
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal error',
        },
      }) + '\n'
    );
  }
});
