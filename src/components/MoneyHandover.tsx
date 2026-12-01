/**
 * Work page, under the work clock: time stamps, not timers.
 *   "ถึงสาขา"           the server time when the team arrived at the branch (table trip_branch_arrivals, migration 0036)
 *   "ส่งมอบเงินที่สาขา" the server time when the team handed the money over (table trip_money_handovers, migration 0032)
 * One press per work day; "กดผิด" (tap twice) removes it so it can be pressed again. Only after "เริ่มการทำงาน"; also after "จบงาน".
 * Shown only when the moneyHandover feature switch is on, see src/lib/features.ts. API: worker/money-routes.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { getBranchArrival, getMoneyHandover, stampBranchArrival, stampMoneyHandover, undoBranchArrival, undoMoneyHandover } from '../lib/api';
import type { TripActivity } from '../lib/types';
import { errMsg, today } from '../lib/utils';
import { ConfirmButton } from './ConfirmButton';
import { useToast } from './Toast';

type Stamp = { time: string; by: string };

interface Kind {
  title: string;
  button: string;
  done: string;
  /** what the stamp is, in messages: "เวลาส่งมอบเงิน" */
  what: string;
  get: (tripId: string) => Promise<Stamp | null>;
  stamp: (tripId: string) => Promise<Stamp | null>;
  undo: (tripId: string) => Promise<void>;
}

const MONEY: Kind = {
  title: 'ส่งมอบเงินที่สาขา', button: 'บันทึกเวลาส่งมอบเงิน', done: 'ส่งมอบเงินแล้วเมื่อ', what: 'เวลาส่งมอบเงิน',
  get: getMoneyHandover, stamp: stampMoneyHandover, undo: undoMoneyHandover,
};
const ARRIVE: Kind = {
  title: 'ถึงสาขา', button: 'บันทึกเวลาถึงสาขา', done: 'ถึงสาขาเมื่อ', what: 'เวลาถึงสาขา',
  get: getBranchArrival, stamp: stampBranchArrival, undo: undoBranchArrival,
};

export const MoneyHandover = ({ trip }: { trip: TripActivity | undefined }) => <StampBox trip={trip} kind={MONEY} />;
export const BranchArrival = ({ trip }: { trip: TripActivity | undefined }) => <StampBox trip={trip} kind={ARRIVE} />;

function StampBox({ trip, kind }: { trip: TripActivity | undefined; kind: Kind }) {
  const toast = useToast();
  const [stamp, setStamp] = useState<Stamp | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const tripId = trip?.id;
  const isToday = trip?.activity_date === today();

  const reload = useCallback(async () => {
    if (!tripId) { setStamp(null); return; }
    try { setStamp(await kind.get(tripId)); }
    catch (e) { setStamp(null); toast(`โหลด${kind.what}ไม่สำเร็จ: ` + errMsg(e)); }
  }, [tripId, toast, kind]);
  useEffect(() => { void reload(); }, [reload, trip?.work_ended_at]);

  async function press() {
    if (!tripId) return;
    setBusy(true);
    try {
      const m = await kind.stamp(tripId);
      setStamp(m);
      toast(`บันทึก${kind.what}แล้ว · ${m?.time} น.`);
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
      await kind.undo(tripId);
      setStamp(null);
      toast(`ยกเลิก${kind.what}แล้ว`);
    } catch (e) {
      toast('ยกเลิกไม่สำเร็จ: ' + errMsg(e));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel money">
      <h2>{kind.title}</h2>
      {!trip ? (
        <>
          <p className="note flush-note">ยังไม่ได้เริ่มการทำงาน</p>
          <button type="button" className="btn work-btn money-btn" disabled>{kind.button}</button>
        </>
      ) : stamp === undefined ? (
        <div className="empty">กำลังโหลด…</div>
      ) : stamp ? (
        <>
          <div className="money-done">
            <span>{kind.done}</span>
            <b className="mono">{stamp.time} น.</b>
            <span className="note">บันทึกโดย {stamp.by}</span>
          </div>
          {isToday && (
            <ConfirmButton className="btn ghost" disabled={busy} onConfirm={() => void undo()}
              confirmText="แตะอีกครั้งเพื่อยกเลิกเวลานี้">กดผิด — ยกเลิก</ConfirmButton>
          )}
        </>
      ) : (
        <button type="button" className="btn work-btn money-btn" disabled={busy || !isToday} onClick={() => void press()}>
          {busy ? 'กำลังบันทึก…' : kind.button}
        </button>
      )}
    </section>
  );
}
