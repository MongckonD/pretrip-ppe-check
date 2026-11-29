/**
 * Admin home ("หน้าหลัก"):
 *   1. ร้านค้าที่ต้องส่ง — the delivery plan of the day (import / add / remove, components DeliveryPlan)
 *   2. เวลาส่งสินค้าที่ร้าน — the store timer report like the Summary page: date range, cards, table (StoreTimes, view v_store_visit_summary)
 *   (1 and 2 are switched off since 2026-11-26)
 *   3. ข้อมูลเวลาร้านค้า — new: stores, time inside, photos, money handover by date range (StoreLog)
 * The vehicle / PPE progress of the day lives on its own tabs (สถานะรถ, PPE, สรุป).
 * Today's view refreshes itself every 2 minutes (only while the page is open on today).
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { RefreshButton } from '../components/RefreshButton';
import { FEATURES } from '../lib/features';
import { today } from '../lib/utils';

// feature-switched parts: loaded only when their switch is on
const DeliveryPlan = lazy(() => import('./DeliveryPlan').then((m) => ({ default: m.DeliveryPlan })));
const StoreTimes = lazy(() => import('./StoreTimes').then((m) => ({ default: m.StoreTimes })));
// new (2026-11-28): ข้อมูลเวลาร้านค้า — from the staff page "บันทึกเวลาร้านค้า" + "ส่งมอบเงินที่สาขา"
const StoreLog = lazy(() => import('./StoreLog').then((m) => ({ default: m.StoreLog })));

const thDay = (d: string) => new Date(`${d}T00:00`).toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const hhmm = (d: Date) => d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

export function AdminHomePage({ go }: { go: (tab: string) => void }) {
  // always today (other days: the date box of each section)
  const [date] = useState(today());
  // bumping it reloads the store times (refresh button / every 2 minutes on today)
  const [refreshKey, setRefreshKey] = useState(0);
  const [updated, setUpdated] = useState(new Date());
  const refresh = () => { setRefreshKey((k) => k + 1); setUpdated(new Date()); };
  useEffect(() => setUpdated(new Date()), [date]);
  useEffect(() => {
    if (date !== today()) return;
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 120_000);
    return () => window.clearInterval(t);
  }, [date]);

  return (
    <div className="home">
      <section className="panel home-head">
        <div>
          <h2 className="flush">{date === today() ? 'วันนี้' : 'ย้อนหลัง'} · {thDay(date)}</h2>
          <span className="note">อัปเดตล่าสุด {hhmm(updated)} น.{date === today() && ' · รีเฟรชเองทุก 2 นาที'}</span>
        </div>
        <div className="row">
          <RefreshButton onRefresh={refresh} />
        </div>
      </section>

      {/* 1. stores each vehicle must deliver to */}
      {/* switched off for now (FEATURES.adminPlan) — kept in the code, not deleted */}
      {FEATURES.storeDelivery && FEATURES.adminPlan && <Suspense fallback={null}><DeliveryPlan date={date} /></Suspense>}
      {/* 2. time at each store (store timer) */}
      {/* switched off for now (FEATURES.storeReports) — kept in the code */}
      {FEATURES.storeDelivery && FEATURES.storeTimer && FEATURES.storeReports && (
        <Suspense fallback={<div className="empty">กำลังโหลด…</div>}><StoreTimes refreshKey={refreshKey} /></Suspense>
      )}
      {/* 3. ข้อมูลเวลาร้านค้า (new store log + money handover), staging only for now */}
      {FEATURES.storeLog && (
        <Suspense fallback={<div className="empty">กำลังโหลด…</div>}><StoreLog refreshKey={refreshKey} /></Suspense>
      )}
      {/* every store part switched off: point to the pages that are in use instead of an empty page */}
      {!FEATURES.storeLog && !(FEATURES.storeDelivery && (FEATURES.adminPlan || (FEATURES.storeTimer && FEATURES.storeReports))) && (
        <section className="panel">
          <p className="note">ส่วนร้านค้าปิดไว้ชั่วคราว · ดูงานของวันนี้ได้ที่หน้าเหล่านี้</p>
          <div className="row">
            <button type="button" className="btn ghost" onClick={() => go('vs')}>สถานะรถ / อนุมัติ</button>
            <button type="button" className="btn ghost" onClick={() => go('ppe')}>ผลการตรวจ PPE</button>
            <button type="button" className="btn ghost" onClick={() => go('sum')}>สรุปผลการทำงาน</button>
          </div>
        </section>
      )}
    </div>
  );
}
