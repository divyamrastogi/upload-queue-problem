import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUploader } from './uploader.ts';
import { fakes, file, flush } from './fakes.ts';

type Snapshot = { items: readonly unknown[]; progress: number };

test('the snapshot is the same object until something changes', async () => {
  const f = fakes();
  const up = createUploader({ transport: f.transport, schedule: f.schedule });
  up.add([file('a', 100), file('b', 300)]);
  await flush();
  const read = () => up.getSnapshot() as Snapshot;

  const before = read();
  assert.equal(read(), before);
  assert.equal(before.progress, 0);

  f.calls[0]!.hooks.onProgress(100);
  const after = read();
  assert.notEqual(after, before);
  assert.equal(after.progress, 0.25);
  assert.equal(after.items[1], before.items[1]); // the other row did not change
});
