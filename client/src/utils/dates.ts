// Dates typed in the browser are days on this device's clock ("2026-12-11").
// The server is sent exact moments: the start of a day, and the start of the day after the last one.

const pad = (n: number) => String(n).padStart(2, '0');
export const toDayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const today = () => toDayString(new Date());

/** The start of a day on this device's clock, as the server expects it. */
export function startOfDay(day: string, addDays = 0): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + addDays).toISOString();
}

export function monthRange(offset = 0): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { from: toDayString(first), to: toDayString(offset === 0 && last > now ? now : last) };
}

/** Query string values for a from/to pair of days, both days included. */
export const periodQuery = (from: string, to: string) => ({ from: startOfDay(from), to: startOfDay(to, 1) });
