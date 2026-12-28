import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalTasksDB } from './db';
import { TrackerRepository } from './TrackerRepository';

describe('TrackerRepository', () => {
  let db: LocalTasksDB;
  let repo: TrackerRepository;

  beforeEach(() => {
    db = new LocalTasksDB(`TrackerTestDB_${crypto.randomUUID()}`);
    repo = new TrackerRepository(db, 'test-pc');
  });

  afterEach(async () => {
    await db.delete();
  });

  it('creates things with client UUIDs, soft-deletes them, and preserves sync_status', async () => {
    const thing = await repo.createThing({
      name: 'Car Battery',
      category: 'component',
      purchase_location: 'Costco',
      expected_life_months: 48,
    });

    expect(thing.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(thing.is_deleted).toBe(false);
    expect(thing.sync_status).toBe('pending');

    await repo.softDeleteThing(thing.id);
    expect(await repo.getAllThings(false)).toHaveLength(0);

    const allWithDeleted = await repo.getAllThings(true);
    expect(allWithDeleted).toHaveLength(1);
    expect(allWithDeleted[0].is_deleted).toBe(true);
    expect(allWithDeleted[0].sync_status).toBe('pending');
  });

  it('enforces two-phase confirm_hash gate on baseline edits', async () => {
    const car = await repo.createThing({
      name: 'Subaru Outback',
      category: 'vehicle',
      purchase_location: 'Dealer A',
    });

    const patch = {
      source: 'gemini',
      operations: [
        {
          op: 'update_thing' as const,
          id: car.id,
          patch: { purchase_location: 'Dealer B' },
        },
      ],
    };

    const blocked = await repo.applyIntakePatch(patch);
    expect(blocked.status).toBe('confirmation_required');
    expect((await repo.getThingById(car.id))?.purchase_location).toBe('Dealer A');

    const confirmed = await repo.applyIntakePatch({
      ...patch,
      confirm_hash: blocked.evaluation.confirm_hash,
    });
    expect(confirmed.status).toBe('applied');
    expect((await repo.getThingById(car.id))?.purchase_location).toBe('Dealer B');
  });

  it('exports and merges Option 1 Drive snapshots losslessly', async () => {
    await repo.seedSampleData();
    const snapshot = await repo.exportDriveSnapshot();

    const db2 = new LocalTasksDB(`TrackerTestDB2_${crypto.randomUUID()}`);
    const repo2 = new TrackerRepository(db2, 'test-phone');
    const counts = await repo2.importDriveSnapshot(snapshot, { markSynced: true });

    expect(counts.things).toBe(3);
    expect(counts.triggers).toBe(5);
    expect(counts.logs).toBe(1);

    const things2 = await repo2.getAllThings(false);
    expect(things2.every((t) => t.sync_status === 'synced')).toBe(true);
    await db2.delete();
  });
});
