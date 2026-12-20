/** Find the next result in the active filter/order without looping to the current prompt. */
export function nextGeneratedIndex<T>(rows: readonly T[], selected: number, isGenerated: (row: T) => boolean): number {
  for (let step = 1; step < rows.length; step++) {
    const index = (selected + step) % rows.length;
    if (isGenerated(rows[index])) return index;
  }
  return -1;
}
