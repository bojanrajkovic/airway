/** Returns `noun` for a count of 1, and `noun` with an "s" for any other count. */
export const pluralize = (count: number, noun: string): string => (count === 1 ? noun : `${noun}s`);
