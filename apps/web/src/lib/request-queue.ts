const tails = new Map<string, Promise<unknown>>();

/**
 * Sends requests that share a key in the order they were made. Each waits for the previous one to
 * finish, so an earlier request that arrives late cannot undo a later change.
 */
export function enqueueRequest<T>(key: string, send: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const result = previous.then(send, send);
  tails.set(key, result);
  const release = () => {
    if (tails.get(key) === result) tails.delete(key);
  };
  result.then(release, release);
  return result;
}
