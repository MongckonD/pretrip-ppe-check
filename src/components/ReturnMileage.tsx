/**
 * Work page: "เลขไมล์กลับถึงสาขา" — the odometer reading when the vehicle is back at the branch, with a dashboard photo.
 * Shows the morning mileage (vehicle check), the return mileage and the distance of the day.
 * The team may correct it the same day. With the switch on, "จบงาน" needs it (the Worker refuses otherwise).
 * Switch: FEATURES.returnMileage. API: worker/money-routes.ts (table trip_return_mileages, migration 0037).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getReturnMileage, saveReturnMileage, signedUrls, uploadPhoto } from '../lib/api';
import { shrinkImage } from '../lib/image';
import type { ReturnMileageInfo, TripActivity } from '../lib/types';
import { errMsg, today } from '../lib/utils';
import { CameraIcon } from './Icons';
import { Lightbox } from './Lightbox';
import { useToast } from './Toast';

const km = (n: number) => n.toLocaleString('th-TH');

export function ReturnMileage({ trip, onChange }: { trip: TripActivity | undefined; onChange?: (saved: boolean) => void }) {
  const toast = useToast();
  const [info, setInfo] = useState<ReturnMileageInfo | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [photo, setPhoto] = useState<{ key: string; url: string } | null>(null);
  const [savedUrl, setSavedUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [zoom, setZoom] = useState('');
  const camRef = useRef<HTMLInputElement>(null);
  const tripId = trip?.id;
  const isToday = trip?.activity_date === today();

  const reload = useCallback(async () => {
    if (!tripId) { setInfo(null); return; }
    try { setInfo(await getReturnMileage(tripId)); }
    catch (e) { setInfo(null); toast('โหลดเลขไมล์กลับไม่สำเร็จ: ' + errMsg(e)); }
  }, [tripId, toast]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { onChange?.(!!info?.ret); }, [info, onChange]);

  const savedPhoto = info?.ret?.photo ?? '';
  useEffect(() => {
    let alive = true;
    if (!savedPhoto) { setSavedUrl(''); return; }
    void signedUrls([savedPhoto]).then((u) => { if (alive) setSavedUrl(u[savedPhoto] ?? ''); });
    return () => { alive = false; };
  }, [savedPhoto]);

  async function onPhoto(file: File | undefined) {
    if (!file || !trip) return;
    setUploading(true);
    try {
      const key = await uploadPhoto(await shrinkImage(file), today(), trip.plate, 'odometer');
      const u = await signedUrls([key]);
      setPhoto({ key, url: u[key] ?? '' });
    } catch (e) {
      toast('อัปโหลดรูปไม่สำเร็จ: ' + errMsg(e));
    } finally {
      setUploading(false);
      if (camRef.current) camRef.current.value = '';
    }
  }

  async function save() {
    if (!tripId) return;
    const v = value.replace(/[,\s]/g, '');
    if (!/^\d{1,7}$/.test(v)) return toast('กรอกเลขไมล์เป็นตัวเลข');
    if (!photo && !savedPhoto) return toast('ถ่ายรูปหน้าปัดเลขไมล์ก่อนบันทึก');
    const start = info?.start_mileage;
    if (start != null && Number(v) < start) return toast(`เลขไมล์น้อยกว่าตอนตรวจรถเช้า (${km(start)})`);
    setBusy(true);
    try {
      const r = await saveReturnMileage(tripId, Number(v), photo?.key);
      setInfo(r);
      setEditing(false);
      setPhoto(null);
      toast('บันทึกเลขไมล์กลับแล้ว');
    } catch (e) {
      toast('บันทึกไม่สำเร็จ: ' + errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function startEdit() {
    setValue(info?.ret ? String(info.ret.mileage) : '');
    setPhoto(null);
    setEditing(true);
  }

  const ret = info?.ret;
  const shownUrl = photo?.url || savedUrl;
  const form = (
    <>
      <div className="rm-start">ไมล์ตอนตรวจรถเช้า <b className="mono">{info?.start_mileage != null ? km(info.start_mileage) : '–'}</b></div>
      <div className="ppe-photo">
        <b>รูปหน้าปัดเลขไมล์</b>
        <input ref={camRef} type="file" accept="image/*" capture="environment" hidden aria-label="ถ่ายรูปหน้าปัด"
          onChange={(e) => void onPhoto(e.target.files?.[0])} />
        {shownUrl ? (
          <button type="button" className="ppe-photo-img" onClick={() => setZoom(shownUrl)} aria-label="ดูรูปหน้าปัด">
            <img src={shownUrl} alt="รูปหน้าปัด" />
          </button>
        ) : <span className="note">ยังไม่มีรูป</span>}
        <button type="button" className={`btn sm${shownUrl ? ' ghost' : ''}`} disabled={uploading || busy} onClick={() => camRef.current?.click()}>
          <span className="ii" aria-hidden><CameraIcon /></span>{uploading ? 'กำลังอัปโหลด…' : shownUrl ? 'ถ่ายใหม่' : 'กดเพื่อถ่ายรูป'}
        </button>
      </div>
      <label className="rm-input">เลขไมล์กลับถึงสาขา
        <input inputMode="numeric" pattern="[0-9]*" value={value} onChange={(e) => setValue(e.target.value)} placeholder="เช่น 43298" />
      </label>
      <div className="row">
        <button type="button" className="btn work-btn money-btn" disabled={busy || uploading || !value.trim() || (!photo && !savedPhoto)} onClick={() => void save()}>
          {busy ? 'กำลังบันทึก…' : 'บันทึกเลขไมล์กลับ'}
        </button>
        {ret && <button type="button" className="btn ghost" disabled={busy} onClick={() => { setEditing(false); setPhoto(null); }}>ยกเลิก</button>}
      </div>
    </>
  );

  return (
    <section className="panel money">
      <h2>เลขไมล์กลับถึงสาขา</h2>
      {!trip ? (
        <p className="note flush-note">ยังไม่ได้เริ่มการทำงาน</p>
      ) : info === undefined ? (
        <div className="empty">กำลังโหลด…</div>
      ) : ret && !editing ? (
        <>
          <div className="rm-done">
            <div><span>ไมล์เช้า</span><b className="mono">{info?.start_mileage != null ? km(info.start_mileage) : '–'}</b></div>
            <div><span>ไมล์กลับ</span><b className="mono">{km(ret.mileage)}</b></div>
            <div className="total"><span>วิ่งวันนี้</span><b className="mono">{ret.distance != null ? `${km(ret.distance)} กม.` : '–'}</b></div>
          </div>
          <div className="row spread">
            <span className="note">บันทึกโดย {ret.by} · {ret.time} น.</span>
            {savedUrl && <button type="button" className="btn ghost sm" onClick={() => setZoom(savedUrl)}>ดูรูปหน้าปัด</button>}
          </div>
          {isToday && <button type="button" className="btn ghost" onClick={startEdit}>แก้ไขเลขไมล์</button>}
        </>
      ) : !isToday ? (
        <p className="note flush-note">ไม่ได้บันทึก</p>
      ) : (editing || !ret) ? form : null}
      {zoom && <Lightbox photos={[{ url: zoom, caption: `รูปหน้าปัด · ${trip?.plate ?? ''}` }]} start={0} onClose={() => setZoom('')} />}
    </section>
  );
}
