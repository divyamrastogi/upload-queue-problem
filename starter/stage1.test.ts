import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUploader } from './uploader.ts';
import { fakes, file, flush } from './fakes.ts';

function setup(concurrency?: number) {
  const f = fakes();
  const up = createUploader({ transport: f.transport, schedule: f.schedule, concurrency });
  const statuses = () => up.getSnapshot().items.map((i) => i.status);
  const item = (n: number) => up.getSnapshot().items[n]!;
  return { ...f, up, statuses, item };
}

test('uploads two at a time, in the order added', async () => {
  const s = setup();
  s.up.add([file('a'), file('b'), file('c')]);
  await flush();
  assert.deepEqual(s.statuses(), ['uploading', 'uploading', 'queued']);
  s.calls[0]!.succeed();
  await flush();
  assert.deepEqual(s.statuses(), ['done', 'uploading', 'uploading']);
});

test('a failed attempt is retried after 1 second', async () => {
  const s = setup();
  s.up.add([file('a')]);
  await flush();
  s.calls[0]!.fail();
  await flush();
  assert.deepEqual(s.statuses(), ['retrying']);
  assert.deepEqual(s.waiting(), [1000]);
  s.runTimers();
  await flush();
  assert.deepEqual(s.statuses(), ['uploading']);
  assert.equal(s.item(0).attempts, 2);
});

test('gives up after three attempts', async () => {
  const s = setup();
  s.up.add([file('a')]);
  await flush();
  for (let attempt = 0; attempt < 3; attempt++) {
    s.calls[attempt]!.fail('server said no');
    await flush();
    s.runTimers();
    await flush();
  }
  assert.deepEqual(s.statuses(), ['failed']);
  assert.equal(s.item(0).error, 'server said no');
  assert.equal(s.calls.length, 3);
});

test('cancelling an upload aborts it and starts the next one', async () => {
  const s = setup(1);
  const [a] = s.up.add([file('a'), file('b')]);
  await flush();
  s.up.cancel(a!);
  await flush();
  assert.equal(s.calls[0]!.hooks.signal.aborted, true);
  assert.deepEqual(s.statuses(), ['cancelled', 'uploading']);
});

test('a cancelled upload stays cancelled if the server answers later', async () => {
  const s = setup();
  const [a] = s.up.add([file('a')]);
  await flush();
  s.up.cancel(a!);
  s.calls[0]!.succeed();
  await flush();
  assert.deepEqual(s.statuses(), ['cancelled']);
});

test('cancelling while waiting to retry stops the retry', async () => {
  const s = setup();
  const [a] = s.up.add([file('a')]);
  await flush();
  s.calls[0]!.fail();
  await flush();
  s.up.cancel(a!);
  s.runTimers();
  await flush();
  assert.deepEqual(s.statuses(), ['cancelled']);
  assert.equal(s.calls.length, 1);
});

test('progress never goes past the file size', async () => {
  const s = setup();
  s.up.add([file('a', 100)]);
  await flush();
  s.calls[0]!.hooks.onProgress(140);
  assert.equal(s.item(0).sent, 100);
});
