export type FileSpec = { name: string; size: number };

export type Hooks = { onProgress: (sent: number) => void; signal: AbortSignal };

/** Uploads one file. Resolves when the server has it, rejects if the attempt fails. */
export type Transport = (file: FileSpec, hooks: Hooks) => Promise<void>;

/** Runs `run` after `ms`. Returns a function that cancels it. */
export type Scheduler = (run: () => void, ms: number) => () => void;

export type Status = 'queued' | 'uploading' | 'retrying' | 'done' | 'failed' | 'cancelled';

export type Item = Readonly<{
  id: string;
  name: string;
  size: number;
  status: Status;
  sent: number;
  attempts: number;
  error?: string;
}>;

export type Snapshot = Readonly<{ items: readonly Item[]; progress: number }>;

export type Options = { transport: Transport; schedule: Scheduler; concurrency?: number };

const MAX_ATTEMPTS = 3;
const RETRY_STEP_MS = 1000;

/** What a file is doing right now. `stop` undoes it: abort the request or clear the timer. */
type Work = { stop: () => void };

export function createUploader({ transport, schedule, concurrency = 2 }: Options) {
  // Items are never mutated, only replaced, so an unchanged row keeps its identity.
  const items = new Map<string, Item>();
  const work = new Map<string, Work>();
  const listeners = new Set<() => void>();
  let queue: string[] = [];
  let snapshot: Snapshot | null = null;
  let n = 0;

  function update(id: string, patch: Partial<Item>) {
    items.set(id, { ...items.get(id)!, ...patch });
    snapshot = null;
  }

  function emit() {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error); // one bad listener must not stop the queue or the others
      }
    }
  }

  function uploading() {
    let count = 0;
    for (const item of items.values()) if (item.status === 'uploading') count++;
    return count;
  }

  function fill() {
    while (uploading() < concurrency && queue.length > 0) start(queue.shift()!);
  }

  function start(id: string) {
    const controller = new AbortController();
    const current: Work = { stop: () => controller.abort() };
    const isCurrent = () => work.get(id) === current;
    work.set(id, current);
    const { name, size, attempts } = items.get(id)!;
    update(id, { status: 'uploading', sent: 0, attempts: attempts + 1 });
    emit();
    if (!isCurrent()) return; // a listener cancelled it

    const onProgress = (sent: number) => {
      if (!isCurrent()) return;
      const next = Math.min(size, Math.max(items.get(id)!.sent, sent));
      if (next === items.get(id)!.sent) return;
      update(id, { sent: next });
      emit();
    };

    let request: Promise<void>;
    try {
      request = transport({ name, size }, { signal: controller.signal, onProgress });
    } catch (error) {
      request = Promise.reject(error);
    }
    request.then(
      () => {
        if (!isCurrent()) return;
        work.delete(id);
        update(id, { status: 'done', sent: size });
        fill();
        emit();
      },
      (error: unknown) => {
        if (!isCurrent()) return;
        work.delete(id);
        fail(id, error instanceof Error ? error.message : String(error));
      },
    );
  }

  function fail(id: string, message: string) {
    const { attempts } = items.get(id)!;
    if (attempts >= MAX_ATTEMPTS) {
      update(id, { status: 'failed', error: message });
    } else {
      update(id, { status: 'retrying' });
      const clear = schedule(() => {
        work.delete(id);
        update(id, { status: 'queued' });
        queue.push(id);
        fill();
        emit();
      }, attempts * RETRY_STEP_MS);
      work.set(id, { stop: clear });
    }
    fill();
    emit();
  }

  function build(): Snapshot {
    const list = [...items.values()];
    let sent = 0;
    let total = 0;
    for (const item of list) {
      if (item.status === 'cancelled') continue;
      sent += item.sent;
      total += item.size;
    }
    return { items: list, progress: total === 0 ? 0 : sent / total };
  }

  return {
    add(files: FileSpec[]): string[] {
      if (files.length === 0) return [];
      const ids = files.map(({ name, size }) => {
        const id = `f${++n}`;
        items.set(id, { id, name, size, status: 'queued', sent: 0, attempts: 0 });
        snapshot = null;
        queue.push(id);
        return id;
      });
      fill();
      emit();
      return ids;
    },

    cancel(id: string) {
      const status = items.get(id)?.status;
      if (status !== 'queued' && status !== 'uploading' && status !== 'retrying') return;
      const current = work.get(id);
      work.delete(id); // first, so anything the abort triggers is already stale
      current?.stop();
      queue = queue.filter((queued) => queued !== id);
      update(id, { status: 'cancelled' });
      fill();
      emit();
    },

    retry(id: string) {
      const status = items.get(id)?.status;
      if (status !== 'failed' && status !== 'cancelled') return;
      update(id, { status: 'queued', sent: 0, attempts: 0, error: undefined });
      queue.push(id);
      fill();
      emit();
    },

    getSnapshot(): Snapshot {
      return (snapshot ??= build());
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
