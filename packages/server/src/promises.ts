/**
 * Waits for every promise in `work` to settle, then returns the values in array order. If any
 * promise rejected, throws the reason of the rejected promise that comes first in `work`, even if a
 * later promise rejected sooner.
 */
export async function settleAll<T>(work: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(work);

  return settled.map((result) => {
    if (result.status === "rejected") {
      throw result.reason;
    }

    return result.value;
  });
}
