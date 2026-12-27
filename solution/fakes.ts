import type { FileSpec, Hooks, Scheduler, Transport } from './uploader.ts';

export type Call = {
  file: FileSpec;
  hooks: Hooks;
  succeed: () => void;
  fail: (message?: string) => void;
};

/** A transport and a clock that the test drives by hand. No real time passes. */
export function fakes() {
  const calls: Call[] = [];
  const timers: { run: () => void; ms: number; live: boolean }[] = [];

  const transport: Transport = (file, hooks) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ file, hooks, succeed: resolve, fail: (message = 'network') => reject(new Error(message)) });
    });

  const schedule: Scheduler = (run, ms) => {
    const timer = { run, ms, live: true };
    timers.push(timer);
    return () => {
      timer.live = false;
    };
  };

  /** Fire every timer that is waiting now. */
  function runTimers() {
    for (const timer of timers.splice(0)) if (timer.live) timer.run();
  }

  const waiting = () => timers.filter((t) => t.live).map((t) => t.ms);

  return { calls, transport, schedule, runTimers, waiting };
}

/** Let promise callbacks run. */
export const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

export const file = (name: string, size = 100): FileSpec => ({ name, size });
