import { jakartaDate } from './jakartaDate';

export const REBIRTH = '2027-01-01';

export function periodStart(on = jakartaDate(new Date())) {
  return on >= REBIRTH ? REBIRTH : '2020-01-01';
}

export function recapStart(months: number | null, on = jakartaDate(new Date())) {
  if (!months) return periodStart(on);
  const date = new Date(on + 'T00:00:00Z');
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  date.setUTCDate(Math.min(day, last.getUTCDate()));
  const start = date.toISOString().slice(0, 10);
  return start < periodStart(on) ? periodStart(on) : start;
}
