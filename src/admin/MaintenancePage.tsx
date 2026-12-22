/**
 * Admin tab "ซ่อมบำรุง" (/admin/maintenance, switch FEATURE_MAINTENANCE, migration 0041):
 * oil change / tyre change due by distance.
 *   latest odometer = the newest reading the teams already send (morning vehicle check, evening return mileage)
 *   next due        = km at the last service + interval ("ระยะที่ตั้งไว้", admin may change it)
 *   status          = ถึงรอบแล้ว (past due) · ใกล้ถึงรอบ (within warn_km) · ยังไม่ถึงรอบ · ยังไม่มีข้อมูล (no service recorded yet)
 *   page            = one card per vehicle, most urgent first, with a fill bar per item; interval settings under the count tiles
 *   about when      = km left ÷ km a day over the last 30 days
 * The admin records each service done (date + odometer); a record entered by mistake can be removed (tap twice).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  addMaintenanceRecord, deleteMaintenanceRecord, getMaintenance, isTestMode, saveMaintenanceItem,
  type MaintData, type MaintItem, type MaintRecord, type MaintVehicle,
} from '../lib/api';
import { errMsg } from '../lib/utils';
import { ConfirmButton } from '../components/ConfirmButton';
import { RefreshButton } from '../components/RefreshButton';
import { useToast } from '../components/Toast';

type St = 'over' | 'soon' | 'none' | 'ok' | 'nokm';
/** plain words for each state; rank = order on the page (most urgent first) */
const ST: Record<St, { text: string; tone: string; pill: string; rank: number }> = {
  over: { text: 'ถึงรอบแล้ว', tone: 'bad', pill: 'f', rank: 0 },
  soon: { text: 'ใกล้ถึงรอบ', tone: 'warn', pill: 'w', rank: 1 },
  none: { text: 'ยังไม่มีบันทึก', tone: 'idle', pill: 'x', rank: 2 },
  nokm: { text: 'ยังไม่มีเลขไมล์', tone: 'idle', pill: 'x', rank: 3 },
  ok: { text: 'ปกติ', tone: 'good', pill: 'p', rank: 4 },
};
const km = (n: number) => n.toLocaleString('th-TH');
const thDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
/** short label on the card ("ถ่ายน้ำมันเครื่อง + เปลี่ยนไส้กรอง" is too long there) */
const SHORT: Record<string, string> = { oil: 'น้ำมันเครื่อง', tire: 'ยาง' };
const short = (it: MaintItem) => SHORT[it.code] ?? it.name;

interface Due { st: St; last: MaintRecord | null; due: number | null; left: number | null; eta: string | null; used: number }
function dueOf(v: MaintVehicle, it: MaintItem, records: MaintRecord[], today: string): Due {
  const mine = records.filter((r) => r.vehicle_id === v.id && r.item_code === it.code);
  const last = mine.reduce<MaintRecord | null>((a, r) => (!a || r.mileage > a.mileage ? r : a), null);
  if (!last) return { st: v.km === null ? 'nokm' : 'none', last: null, due: null, left: null, eta: null, used: 0 };
  const due = last.mileage + it.interval_km;
  if (v.km === null) return { st: 'nokm', last, due, left: null, eta: null, used: 0 };
  const left = due - v.km;
  const st: St = left <= 0 ? 'over' : left <= it.warn_km ? 'soon' : 'ok';
  const eta = left > 0 && v.km_per_day ? new Date(Date.parse(today) + Math.ceil(left / v.km_per_day) * 86400_000).toISOString().slice(0, 10) : null;
  const used = Math.min(1, Math.max(0, (v.km - last.mileage) / it.interval_km));
  return { st, last, due, left, eta, used };
}

/** vehicles with at least one item within its warning distance ("เตือนก่อน … กม.") or past due — the number on the ซ่อมบำรุง tab */
export function countOverdue(data: MaintData): number {
  return data.vehicles.filter((v) => data.items.some((it) => {
    const st = dueOf(v, it, data.records, data.today).st;
    return st === 'over' || st === 'soon';
  })).length;
}
/** fired by the page after every load, so the tab number follows a record saved / deleted there */
export const MAINT_DUE_CHANGED = 'maint-due-changed';

/** number for the tab: loaded once when the admin page opens, again when the browser tab comes back, and on every page load */
export function useMaintDue(on: boolean): number {
  const [n, setN] = useState(0);
  const load = useCallback(async () => {
    try { setN(countOverdue(await getMaintenance())); } catch { /* keep the last number */ }
  }, []);
  useEffect(() => {
    if (!on || isTestMode) return;
    load();
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    const onChanged = (e: Event) => setN((e as CustomEvent<number>).detail);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(MAINT_DUE_CHANGED, onChanged);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(MAINT_DUE_CHANGED, onChanged); };
  }, [on, load]);
  return n;
}

export function MaintenancePage() {
  const [data, setData] = useState<MaintData | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<St | 'all'>('all');
  const [recordFor, setRecordFor] = useState<{ v: MaintVehicle; code: string } | null>(null);
  const [historyFor, setHistoryFor] = useState<MaintVehicle | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const d = await getMaintenance();
      setData(d);
      window.dispatchEvent(new CustomEvent(MAINT_DUE_CHANGED, { detail: countOverdue(d) }));
    } catch (e) { setError(errMsg(e)); }
  }, []);
  useEffect(() => { if (!isTestMode) load(); }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data.vehicles.map((v) => {
      const dues = data.items.map((it) => dueOf(v, it, data.records, data.today));
      const worst = dues.reduce<St>((w, d) => (ST[d.st].rank < ST[w].rank ? d.st : w), 'ok');
      return { v, dues, worst };
    }).sort((a, b) => ST[a.worst].rank - ST[b.worst].rank || a.v.plate.localeCompare(b.v.plate, 'th'));
  }, [data]);

  if (isTestMode) return <section className="panel"><div className="empty">หน้าซ่อมบำรุงใช้ได้เมื่อเชื่อมกับฐานข้อมูลจริงเท่านั้น</div></section>;
  if (error) {
    return (
      <section className="panel error-panel">
        <b>โหลดข้อมูลซ่อมบำรุงไม่สำเร็จ</b><div className="note">{error}</div>
        <button className="btn sm" onClick={load}>ลองใหม่</button>
      </section>
    );
  }
  if (!data) return <div className="empty">กำลังโหลด…</div>;

  // a vehicle is counted once, by its most urgent item
  const count = (s: St) => rows.filter((r) => r.worst === s || (s === 'none' && r.worst === 'nokm')).length;
  const shown = filter === 'all' ? rows : rows.filter((r) => r.worst === filter || (filter === 'none' && r.worst === 'nokm'));
  const tiles: { s: St; title: string }[] = [
    { s: 'over', title: 'ถึงรอบแล้ว' },
    { s: 'soon', title: 'ใกล้ถึงรอบ' },
    { s: 'ok', title: 'ปกติ' },
    { s: 'none', title: 'ยังไม่มีบันทึก' },
  ];

  return (
    <>
      <div className="kpis lic-kpis mnt-kpis">
        {tiles.map((t) => (
          <button key={t.s} type="button" className={`kpi ${ST[t.s].tone}${filter === t.s ? ' picked' : ''}`}
            aria-pressed={filter === t.s} onClick={() => setFilter(filter === t.s ? 'all' : t.s)}>
            <b>{count(t.s)}</b><span>{t.title} (คัน)</span>
          </button>
        ))}
      </div>

      <Intervals items={data.items} onSaved={load} />

      <div className="row spread mnt-bar">
        <h2 className="flush">{filter === 'all' ? `รถทั้งหมด (${rows.length})` : `${tiles.find((t) => t.s === filter)?.title} (${shown.length})`}</h2>
        <div className="row">
          {filter !== 'all' && <button className="btn ghost sm" onClick={() => setFilter('all')}>แสดงทั้งหมด</button>}
          <RefreshButton onRefresh={load} />
        </div>
      </div>

      {shown.length ? (
        <div className="mnt-cards">
          {shown.map(({ v, dues, worst }) => (
            <article key={v.id} className="mnt-card">
              <header className="mnt-card-h">
                <div>
                  <div className="mnt-plate">{v.plate}</div>
                  <div className="note">
                    {v.km === null ? 'ยังไม่มีเลขไมล์' : <>เลขไมล์ล่าสุด <b>{km(v.km)}</b></>}
                    {v.km_date && ` · ${thDay(v.km_date)}`}
                  </div>
                </div>
                <span className={`pill ${ST[worst].pill}`}>{ST[worst].text}</span>
              </header>
              {dues.map((d, i) => {
                const it = data.items[i];
                const urgent = d.st === 'over' || d.st === 'soon';
                return (
                  <div key={it.code} className={`mnt-line ${ST[d.st].tone}`}>
                    <div className="row spread">
                      <span className="mnt-name">{short(it)}</span>
                      <span className="mnt-big">
                        {d.left !== null ? (d.left > 0 ? `อีก ${km(d.left)} กม.` : `เกิน ${km(-d.left)} กม.`) : '–'}
                      </span>
                    </div>
                    {d.left !== null && <div className="mnt-meter" aria-hidden><i style={{ width: `${Math.max(4, d.used * 100)}%` }} /></div>}
                    <div className="row spread mnt-foot">
                      <span className="note">
                        {d.due !== null
                          ? <>ครบที่ {km(d.due)}{d.eta ? ` (ราว ${thDay(d.eta)})` : ''}</>
                          : ST[d.st].text}
                      </span>
                      <button type="button" className={`btn sm${urgent ? '' : ' ghost'}`} onClick={() => setRecordFor({ v, code: it.code })}>
                        บันทึก
                      </button>
                    </div>
                  </div>
                );
              })}
              <button type="button" className="btn ghost sm mnt-hist" onClick={() => setHistoryFor(v)}>ประวัติ</button>
            </article>
          ))}
        </div>
      ) : <section className="panel"><div className="empty">{rows.length ? 'ไม่มีรถในกลุ่มนี้' : 'ยังไม่มีรถที่ใช้งานอยู่'}</div></section>}

      {recordFor && <RecordDialog data={data} v={recordFor.v} code={recordFor.code} onClose={() => setRecordFor(null)} onSaved={async () => { setRecordFor(null); await load(); }} />}
      {historyFor && <HistoryDialog data={data} v={historyFor} onClose={() => setHistoryFor(null)} onChanged={load} />}
    </>
  );
}

/** "ตั้งค่ารอบการเปลี่ยน": every item's interval, editable; shown open under the count tiles */
function Intervals({ items, onSaved }: { items: MaintItem[]; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [edit, setEdit] = useState<{ code: string; interval: string; warn: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!edit) return;
    const interval = Number(edit.interval.replace(/,/g, '')), warn = Number(edit.warn.replace(/,/g, ''));
    if (!Number.isInteger(interval) || !Number.isInteger(warn)) return setError('กรอกเป็นตัวเลข');
    setBusy(true); setError('');
    try { await saveMaintenanceItem(edit.code, interval, warn); toast('บันทึกรอบแล้ว'); setEdit(null); await onSaved(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <section className="panel mnt-set">
      <h2 className="flush">ระยะเปลี่ยน</h2>
      <div className="mnt-items">
        {items.map((it) => (
          <div key={it.code} className="mnt-item">
            <div><b>{it.name}</b>
              <div className="note">ทุก {km(it.interval_km)} กม. · เตือนก่อน {km(it.warn_km)} กม.</div></div>
            {edit?.code === it.code ? (
              <div className="row mnt-edit">
                <label className="rp-field"><span className="ro-label">ทุก (กม.)</span>
                  <input inputMode="numeric" value={edit.interval} onChange={(e) => setEdit({ ...edit, interval: e.target.value })} /></label>
                <label className="rp-field"><span className="ro-label">เตือนก่อน (กม.)</span>
                  <input inputMode="numeric" value={edit.warn} onChange={(e) => setEdit({ ...edit, warn: e.target.value })} /></label>
                <button type="button" className="btn sm" disabled={busy} onClick={() => void save()}>บันทึก</button>
                <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { setEdit(null); setError(''); }}>ยกเลิก</button>
              </div>
            ) : (
              <button type="button" className="btn ghost sm" onClick={() => setEdit({ code: it.code, interval: String(it.interval_km), warn: String(it.warn_km) })}>แก้ไข</button>
            )}
          </div>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
    </section>
  );
}

function Dlg({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return createPortal(
    <div className="dlg-back" onClick={onClose}>
      <div className="dlg mnt-dlg" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row spread dlg-head">
          <h2 className="flush">{title}</h2>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="ปิด">✕ ปิด</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function RecordDialog({ data, v, code, onClose, onSaved }: { data: MaintData; v: MaintVehicle; code: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [item, setItem] = useState(code);
  const [date, setDate] = useState(data.today);
  const [mileage, setMileage] = useState(v.km === null ? '' : String(v.km));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = Number(mileage.replace(/,/g, ''));
  const tooHigh = v.km !== null && Number.isFinite(n) && n > v.km;
  async function save() {
    if (!mileage.trim() || !Number.isInteger(n) || n < 0) return setError('กรอกเลขไมล์ตอนที่ทำเป็นตัวเลข');
    setBusy(true); setError('');
    try {
      await addMaintenanceRecord({ vehicle_id: v.id, item_code: item, done_date: date, mileage: n, note });
      toast(`บันทึก ${data.items.find((i) => i.code === item)?.name ?? ''} ของ ${v.plate} แล้ว`);
      await onSaved();
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  }
  return (
    <Dlg title={`บันทึกซ่อมบำรุง · ${v.plate}`} onClose={onClose}>
      <div className="mnt-form">
        <label className="rp-field"><span className="ro-label">รายการ</span>
          <select value={item} onChange={(e) => setItem(e.target.value)}>
            {data.items.map((it) => <option key={it.code} value={it.code}>{it.name}</option>)}
          </select></label>
        <label className="rp-field"><span className="ro-label">วันที่ทำ</span>
          <input type="date" value={date} max={data.today} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="rp-field"><span className="ro-label">เลขไมล์ (กม.)</span>
          <input inputMode="numeric" value={mileage} onChange={(e) => setMileage(e.target.value)} /></label>
        <label className="rp-field"><span className="ro-label">หมายเหตุ (ไม่บังคับ)</span>
          <input value={note} maxLength={200} placeholder="เช่น ชื่ออู่" onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      {v.km !== null && <p className="note">เลขไมล์ล่าสุดในระบบ {km(v.km)} กม.{v.km_date ? ` (${thDay(v.km_date)})` : ''}</p>}
      {tooHigh && <p className="note warn-text">เลขไมล์ที่กรอกมากกว่าเลขไมล์ล่าสุดในระบบ ตรวจอีกครั้งก่อนบันทึก</p>}
      {error && <div className="error">{error}</div>}
      <div className="row end"><button type="button" className="btn" disabled={busy} onClick={() => void save()}>บันทึก</button></div>
    </Dlg>
  );
}

function HistoryDialog({ data, v, onClose, onChanged }: { data: MaintData; v: MaintVehicle; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [error, setError] = useState('');
  const list = data.records.filter((r) => r.vehicle_id === v.id);
  const name = (c: string) => data.items.find((i) => i.code === c)?.name ?? c;
  async function remove(r: MaintRecord) {
    setError('');
    try { await deleteMaintenanceRecord(r.id); toast('ลบบันทึกแล้ว'); await onChanged(); } catch (e) { setError(errMsg(e)); }
  }
  return (
    <Dlg title={`ประวัติ · ${v.plate}`} onClose={onClose}>
      {error && <div className="error">{error}</div>}
      {list.length ? (
        <div className="tbl">
          <table>
            <thead><tr><th>วันที่</th><th>รายการ</th><th className="num">เลขไมล์</th><th>หมายเหตุ</th><th /></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td>{thDay(r.done_date)}</td><td>{name(r.item_code)}</td><td className="num">{km(r.mileage)}</td><td className="note">{r.note ?? ''}</td>
                  <td><ConfirmButton onConfirm={() => void remove(r)} confirmText="แตะอีกครั้งเพื่อลบ">ลบ</ConfirmButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="empty">ยังไม่มีประวัติ</div>}
    </Dlg>
  );
}
