/**
 * Work page, under the work clock: "ส่งมอบเงินที่สาขา" — a time stamp, not a timer.
 * One press = the server time when the team handed the money over at the branch (that vehicle's work day).
 * "กดผิด" (tap twice) removes it so it can be pressed again. Only after "เริ่มการทำงาน"; also after "จบงาน".
 * Shown only when the moneyHandover feature switch is on (staging), see src/lib/features.ts.
 * API: worker/money-routes.ts (table trip_money_handovers, migration 0032).
 */
import { useCallback, useEffect, useState } from 'react';
import { getMoneyHandover, stampMoneyHandover, undoMoneyHandover } from '../lib/api';
import type { MoneyHandover as Stamp, TripActivity } from '../lib/types';
import { errMsg, today } from '../lib/utils';
import { ConfirmButton } from './ConfirmButton';
import { useToast } from './Toast';

export function MoneyHandover({ trip }: { trip: TripActivity | undefined }) {
  const toast = useToast();
  const [money, setMoney] = useState<Stamp | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const tripId = trip?.id;
  const isToday = trip?.activity_date === today();

  const reload = useCallback(async () => {
    if (!tripId) { setMoney(null); return; }
    try { setMoney(await getMoneyHandover(tripId)); }
    catch (e) { setMoney(null); toast('โหลดเวลาส่งมอบเงินไม่สำเร็จ: ' + errMsg(e)); }
  }, [tripId, toast]);
  useEffect(() => { void reload(); }, [reload, trip?.work_ended_at]);

  async function stamp() {
    if (!tripId) return;
    setBusy(true);
    try {
      const m = await stampMoneyHandover(tripId);
      setMoney(m);
      toast(`บันทึกเวลาส่งมอบเงินแล้ว · ${m?.time} น.`);
    } catch (e) {
      toast('บันทึกไม่สำเร็จ: ' + errMsg(e));
      void reload(); // a teammate may have pressed it on another phone
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!tripId) return;
    setBusy(true);
    try {
      await undoMoneyHandover(tripId);
      setMoney(null);
      toast('ยกเลิกเวลาส่งมอบเงินแล้ว — กดบันทึกใหม่ได้');
    } catch (e) {
      toast('ยกเลิกไม่สำเร็จ: ' + errMsg(e));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel money">
      <h2>ส่งมอบเงินที่สาขา</h2>
      {!trip ? (
        <>
          <p className="note flush-note">ยังไม่ได้เริ่มการทำงาน — กด "เริ่มการทำงาน" ในกล่องแรกก่อน จึงจะบันทึกเวลาส่งมอบเงินได้</p>
          <button type="button" className="btn work-btn money-btn" disabled>บันทึกเวลาส่งมอบเงิน</button>
        </>
      ) : money === undefined ? (
        <div className="empty">กำลังโหลด…</div>
      ) : money ? (
        <>
          <div className="money-done">
            <span>ส่งมอบเงินแล้วเมื่อ</span>
            <b className="mono">{money.time} น.</b>
            <span className="note">บันทึกโดย {money.by}</span>
          </div>
          {isToday && (
            <ConfirmButton className="btn ghost" disabled={busy} onConfirm={() => void undo()}
              confirmText="แตะอีกครั้งเพื่อยกเลิกเวลานี้">กดผิด — ยกเลิก</ConfirmButton>
          )}
        </>
      ) : (
        <>
          <p className="note flush-note">กดตอนส่งมอบเงินที่สาขา ระบบบันทึกเวลาขณะนั้นให้เลย (เวลาจากเซิร์ฟเวอร์)</p>
          <button type="button" className="btn work-btn money-btn" disabled={busy || !isToday} onClick={() => void stamp()}>
            {busy ? 'กำลังบันทึก…' : 'บันทึกเวลาส่งมอบเงิน'}
          </button>
        </>
      )}
    </section>
  );
}
