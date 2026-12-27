# Upload queue

The code behind the "uploads" panel of a web app, in TypeScript. It works when nothing goes wrong, has
bugs, and is hard to change. Your job is to improve it.

```
starter/    uploader.ts, fakes.ts, stage1.test.ts, stage3.test.ts
```

Needs Node 22.18 or newer (runs TypeScript directly, no install). Run:

```
node --test starter/stage1.test.ts
node --test starter/stage3.test.ts
```

Optional type check: `npm install && npm run typecheck`.

`fakes.ts` gives tests a transport and a clock that they drive by hand. You should not need to edit it.

## Rules

- `add` queues files and returns their ids.
- At most `concurrency` files (default 2) are `uploading` at once. Queued files start in the order they
  joined the queue.
- A failed attempt is retried: after 1 second, then after 2 seconds. A file gets three attempts in all,
  then it is `failed` and `error` holds the last message. While it waits it is `retrying` and takes no
  upload slot. When the wait ends it joins the back of the queue.
- `cancel` works on a `queued`, `uploading` or `retrying` file. It aborts the attempt's `signal` and
  frees the slot at once.
- `retry` works on a `failed` or `cancelled` file only. It starts again with three fresh attempts.
- Only the current attempt of a file may change it. Anything that arrives later from an old attempt
  (progress, success or failure) is ignored.
- `sent` is between 0 and the file size. It does not go down during an attempt.
- `subscribe` calls the listener after every change and returns a function that unsubscribes.

## Stage 1: make `stage1.test.ts` pass

The tests do not cover every rule above. Add tests where you think they are needed.

## Stage 2: restructure

Make the code easy to change, with the tests still passing. No `any`.

## Stage 3: a snapshot the UI can use

A React component will read this with `useSyncExternalStore`, with one memoised row per file.

- `getSnapshot()` returns the same object until something changes.
- An item that did not change is the same object as in the previous snapshot.
- The snapshot gains `progress`: bytes sent divided by total bytes, over all files that are not
  cancelled. It is 0 when there are none.

`stage3.test.ts` has one example. Write the other tests you would want.
