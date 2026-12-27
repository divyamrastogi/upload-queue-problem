import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUploader } from './uploader.ts';
import type { Options } from './uploader.ts';
import { fakes, file, flush } from './fakes.ts';

function setup(extra: Partial<Options> = {}) {
  const f = fakes();
  const up = createUploader({ transport: f.transport, schedule: f.schedule, ...extra });
  const statuses = () => up.getSnapshot().items.map((i) => i.status);
  const item = (n: number) => up.getSnapshot().items[n]!;
  return { ...f, up, statuses, item };
}

test('an old attempt cannot touch the new one after cancel then retry', async () => {
  const s = setup();
  const [a] = s.up.add([file('a')]);
  await flush();
  s.up.cancel(a!);
  s.up.retry(a!);
  await flush();
  s.calls[0]!.hooks.onProgress(90);
  assert.equal(s.item(0).sent, 0);
  s.calls[0]!.succeed();
  await flush();
  assert.deepEqual(s.statuses(), ['uploading']);
});

test('retry does nothing to an upload that is running or done', async () => {
  const s = setup();
  const [a] = s.up.add([file('a')]);
  await flush();
  s.up.retry(a!);
  await flush();
  assert.equal(s.calls.length, 1);
  s.calls[0]!.succeed();
  await flush();
  s.up.retry(a!);
  await flush();
  assert.deepEqual(s.statuses(), ['done']);
  assert.equal(s.calls.length, 1);
});

test('a transport that throws counts as a failed attempt', async () => {
  const s = setup({
    transport: () => {
      throw new Error('boom');
    },
  });
  s.up.add([file('a')]);
  await flush();
  assert.deepEqual(s.statuses(), ['retrying']);
});

test('unsubscribing during a change does not skip the next listener', async () => {
  const s = setup();
  const [a] = s.up.add([file('a')]);
  await flush();
  let second = 0;
  const off = s.up.subscribe(() => off());
  s.up.subscribe(() => second++);
  s.up.cancel(a!);
  await flush();
  assert.ok(second > 0);
});

test('progress does not go down and progress ignores cancelled files', async () => {
  const s = setup();
  const [, b] = s.up.add([file('a'), file('b')]);
  await flush();
  s.calls[0]!.hooks.onProgress(60);
  s.calls[0]!.hooks.onProgress(40);
  assert.equal(s.item(0).sent, 60);
  s.up.cancel(b!);
  assert.equal(s.up.getSnapshot().progress, 0.6);
  assert.equal(createUploader(s).getSnapshot().progress, 0);
});

test('a retried file joins the back of the queue', async () => {
  const s = setup({ concurrency: 1 });
  s.up.add([file('a'), file('b'), file('c')]);
  await flush();
  s.calls[0]!.fail();
  await flush();
  s.runTimers();
  await flush();
  s.calls[1]!.succeed();
  await flush();
  assert.deepEqual(s.statuses(), ['queued', 'done', 'uploading']);
});

test('a listener may cancel a file as soon as it starts', async () => {
  const s = setup();
  s.up.subscribe(() => {
    if (s.item(0).status === 'uploading') s.up.cancel(s.item(0).id);
  });
  s.up.add([file('a')]);
  await flush();
  assert.deepEqual(s.statuses(), ['cancelled']);
  assert.equal(s.calls.length, 0);
});
