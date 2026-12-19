export interface Entry {
  id: number;
  amount: number;
}

export function flagEntries(entries: Entry[]): number[] {
  throw new Error(`not implemented: ${entries.length}`);
}
