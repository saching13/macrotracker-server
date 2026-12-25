import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backup } from '@macrotracker/shared';
import { exportOf, readHere } from '../../src/backups/contents';
import { openFile, packFile } from '../../src/backups/file';
import { review } from '../../src/backups/replacing';
import { steps } from '../../src/backups/steps';
import { replaceAll } from '../../src/data/replace';
import { reference_foods } from '../../src/db/schema';
import { testData } from '../../test/db';
import { markSynced } from '../../test/plan-rows';
import { sampleRow } from '../../test/rows';

/*
 * fixtures/switch/from-new-app.json.gz: this app's export of made-up data,
 * which the old app's own code restores and checks row by row
 * (scripts/gen-switch-fixtures.sh). After a change to what's exported, run
 * this with UPDATE_GOLDEN=1, then that script.
 */

const path = (name: string) => join(__dirname, '../../../../fixtures/switch', name);
const go = steps();

/** What the old app's own backup holds, a few USDA foods, and foods and recipes with the columns only this app has. */
async function seeded() {
  const { data } = await testData(() => new Date('2026-02-03T04:05:06.000Z'));
  markSynced(data);
  for (const [i, name] of ['Apples, raw', 'Bananas, raw', 'Crème, “thick”'].entries()) {
    const {
      is_favorite: _f,
      archived: _a,
      ...row
    } = sampleRow('foods', { id: `usda-${i + 1}`, name, source: 'usda' });
    data.db
      .insert(reference_foods)
      .values(row as never)
      .run();
  }
  const { replacement, here } = review(
    data,
    await openFile(new Uint8Array(readFileSync(path('old-app.json.gz'))), null, go),
  );
  await replaceAll(data, replacement, here.version);
  await data.write([
    { table: 'foods', op: 'upsert', row: sampleRow('foods', { id: 'food-new', name: 'Müsli', archived: 1 }) },
    { table: 'recipes', op: 'upsert', row: sampleRow('recipes', { id: 'recipe-new', archived: 1 }) },
    {
      table: 'log_entries',
      op: 'upsert',
      row: sampleRow('log_entries', { id: 'entry-new', food_id: 'food-new' }),
    },
  ]);
  return data;
}

it('the export the old app restores is still what this app makes', async () => {
  const data = await seeded();
  const b = exportOf(data, readHere(data), { at: data.now(), appVersion: '0.1.0' });
  if (process.env.UPDATE_GOLDEN) writeFileSync(path('from-new-app.json.gz'), await packFile(b, null, go));
  const file = await openFile(new Uint8Array(readFileSync(path('from-new-app.json.gz'))), null, go);
  expect(file).toEqual(JSON.parse(backup.backupJson(b)));
  // Not an empty check: every table the account has is in it.
  for (const [table, rows] of Object.entries(file.tables)) {
    expect([table, rows.length > 0]).toEqual([table, table !== 'engine_state_table']);
  }
});
