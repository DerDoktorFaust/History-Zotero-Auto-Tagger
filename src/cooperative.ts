/** A resolved promise stays in the microtask queue. A timer gives the host a
 * turn to handle input, paint progress and deliver cancellation. */
export async function yieldToHost(cancel?: { check(): void }): Promise<void> {
  cancel?.check();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  cancel?.check();
}

export function workSlices(cancel: { check(): void }) {
  const now = () =>
    typeof performance === "undefined" ? Date.now() : performance.now();
  let started = now();
  return () => {
    cancel.check();
    if (now() - started < 12) return;
    return yieldToHost(cancel).then(() => {
      started = now();
    });
  };
}

export function finishWork<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

export async function runWork<T>(
  work: Generator<void, T>,
  cancel: { check(): void },
): Promise<T> {
  const checkpoint = workSlices(cancel);
  for (;;) {
    const pause = checkpoint();
    if (pause) await pause;
    const step = work.next();
    if (step.done) return step.value;
  }
}
