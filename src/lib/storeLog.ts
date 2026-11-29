/**
 * บันทึกเวลาร้านค้า: shared time math for the admin home (src/admin/StoreLog.tsx) and the Data page (DATA เวลาร้านค้า).
 */
import { hhmm } from './storeVisit';
import type { StoreLogDay, StorePhoto } from './types';

/** "HH:MM" Thai time, '' when there is no time */
export const tm = (iso: string | null | undefined) => (iso ? hhmm(iso) : '');
/** minutes inside the store (null while the timer runs or was never started) */
export const storeMin = (s: StorePhoto) => (s.started_at && s.ended_at ? (Date.parse(s.ended_at) - Date.parse(s.started_at)) / 60_000 : null);
/**
 * travel time to store i (minutes): store 1 = "เริ่มการทำงาน" → its timer start;
 * store 2, 3 … = the timer stop of the store before → this store's timer start. null when a time is missing.
 */
export const travelFrom = (d: StoreLogDay, i: number) => (i === 0 ? d.work_started_at : d.stores[i - 1].ended_at);
export const travelMin = (d: StoreLogDay, i: number) => {
  const from = travelFrom(d, i);
  const to = d.stores[i]?.started_at;
  return from && to ? (Date.parse(to) - Date.parse(from)) / 60_000 : null;
};
export const travelNote = (d: StoreLogDay, i: number) => (i === 0 ? 'จากเริ่มงาน' : `จากหยุดเวลาร้านที่ ${i}`) + (travelFrom(d, i) ? ` ${tm(travelFrom(d, i))}` : '');
