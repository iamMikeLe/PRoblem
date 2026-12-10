/**
 * In-place reviews of one project share its checkout: run their starts, closes, refreshes and
 * background checks one at a time per project.
 */
export type CheckoutQueue = <T>(projectId: string, task: () => Promise<T>) => Promise<T>;

export function createCheckoutQueue(): CheckoutQueue {
  const queues = new Map<string, Promise<unknown>>();
  return (projectId, task) => {
    const previous = queues.get(projectId) ?? Promise.resolve();
    const run = previous.then(task, task);
    queues.set(
      projectId,
      run.catch(() => undefined),
    );
    return run;
  };
}
