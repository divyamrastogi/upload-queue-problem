export type FileSpec = { name: string; size: number };

export type Hooks = { onProgress: (sent: number) => void; signal: AbortSignal };

/** Uploads one file. Resolves when the server has it, rejects if the attempt fails. */
export type Transport = (file: FileSpec, hooks: Hooks) => Promise<void>;

/** Runs `run` after `ms`. Returns a function that cancels it. */
export type Scheduler = (run: () => void, ms: number) => () => void;

export type Status = 'queued' | 'uploading' | 'retrying' | 'done' | 'failed' | 'cancelled';

export type Item = {
  id: string;
  name: string;
  size: number;
  status: Status;
  sent: number;
  attempts: number;
  error?: string;
};

export type Options = { transport: Transport; schedule: Scheduler; concurrency?: number };

export function createUploader(options: Options) {
  const items: Item[] = [];
  const controllers: { [id: string]: AbortController } = {};
  const listeners: (() => void)[] = [];
  let queue: string[] = [];
  let active = 0;
  let n = 0;

  function changed() {
    for (let i = 0; i < listeners.length; i++) listeners[i]();
  }

  function next() {
    while (active < (options.concurrency || 2) && queue.length > 0) {
      const id = queue.shift();
      for (let i = 0; i < items.length; i++) {
        if (items[i].id === id && items[i].status === 'queued') {
          const item = items[i];
          const c = new AbortController();
          controllers[item.id] = c;
          item.status = 'uploading';
          item.sent = 0;
          item.attempts = item.attempts + 1;
          active++;
          changed();
          options
            .transport(
              { name: item.name, size: item.size },
              {
                signal: c.signal,
                onProgress: (sent) => {
                  if (item.status !== 'done') {
                    item.sent = sent;
                    changed();
                  }
                },
              },
            )
            .then(() => {
              item.status = 'done';
              item.sent = item.size;
              active--;
              changed();
              next();
            })
            .catch((e: Error) => {
              if (item.status === 'cancelled') return;
              active--;
              if (item.attempts <= 3) {
                item.status = 'retrying';
                changed();
                options.schedule(() => {
                  item.status = 'queued';
                  queue.push(item.id);
                  changed();
                  next();
                }, item.attempts * 1000);
              } else {
                item.status = 'failed';
                item.error = e.message;
                changed();
              }
              next();
            });
        }
      }
    }
  }

  return {
    add(files: FileSpec[]): string[] {
      const ids: string[] = [];
      for (let i = 0; i < files.length; i++) {
        n++;
        const id = 'f' + n;
        items.push({ id, name: files[i].name, size: files[i].size, status: 'queued', sent: 0, attempts: 0 });
        queue.push(id);
        ids.push(id);
      }
      changed();
      next();
      return ids;
    },

    cancel(id: string) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].id === id && items[i].status !== 'done' && items[i].status !== 'failed') {
          items[i].status = 'cancelled';
          if (controllers[id]) controllers[id].abort();
          queue = queue.filter((x) => x !== id);
          changed();
        }
      }
    },

    retry(id: string) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].id === id) {
          items[i].status = 'queued';
          items[i].sent = 0;
          items[i].attempts = 0;
          items[i].error = undefined;
          queue.push(id);
          changed();
          next();
        }
      }
    },

    getSnapshot(): { items: readonly Item[] } {
      return { items: items.map((x) => ({ ...x })) };
    },

    subscribe(listener: () => void): () => void {
      listeners.push(listener);
      return () => {
        listeners.splice(listeners.indexOf(listener), 1);
      };
    },
  };
}
