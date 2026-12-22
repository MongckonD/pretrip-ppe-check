/**
 * ซ่อมบำรุงรถ (admin tab, migration 0041, switch FEATURE_MAINTENANCE): service intervals by distance.
 *   GET    /api/admin/maintenance                 items + every active vehicle's latest odometer + all service records
 *   POST   /api/admin/maintenance/records         { vehicle_id, item_code, done_date, mileage, note } a service done
 *   DELETE /api/admin/maintenance/records/:id     remove a record entered by mistake
 *   PUT    /api/admin/maintenance/items/:code     { interval_km, warn_km } change an interval
 * Latest odometer = the newest reading the teams already send: the morning vehicle check (vehicle_inspections.mileage)
 * or, later the same day, the return mileage (trip_return_mileages). km/day = change over the last 30 days.
 * Due / soon / overdue is worked out on the page (src/admin/MaintenancePage.tsx) from these numbers.
 */
import { requireRole } from './auth';
import { bad, conflict, json, notFound } from './http';
import { audit, type Ctx, type Env } from './routes';
import { isDate, str, todayTH } from './validate';

const RATE_DAYS = 30;

function requireFeature(env: Env) {
  if (env.FEATURE_MAINTENANCE !== '1') throw notFound('ไม่พบ API นี้');
}
const int = (v: unknown, label: string, min: number, max: number) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad(`${label}ต้องเป็นตัวเลข ${min.toLocaleString()}–${max.toLocaleString()}`);
  return v;
};

/** GET /api/admin/maintenance */
export async function getMaintenance({ env, actor }: Ctx) {
  requireFeature(env);
  requireRole(actor, 'admin');
  const today = todayTH();
  const since = new Date(Date.parse(today) - RATE_DAYS * 86400_000).toISOString().slice(0, 10);
  const returns = env.FEATURE_RETURN_MILEAGE === '1';
  const [items, vehicles, recent, records] = await env.DB.batch([
    env.DB.prepare(`SELECT code, name, interval_km, warn_km FROM maintenance_items WHERE active = 1 ORDER BY sort_order, code`),
    // newest morning reading of each active vehicle (index vehicle_inspections_vehicle_idx)
    env.DB.prepare(
      `SELECT v.id, v.plate, v.type,
              (SELECT inspect_date FROM vehicle_inspections WHERE vehicle_id = v.id ORDER BY inspect_date DESC LIMIT 1) AS d,
              (SELECT mileage FROM vehicle_inspections WHERE vehicle_id = v.id ORDER BY inspect_date DESC LIMIT 1) AS m
       FROM vehicles v
       WHERE v.active = 1 AND (v.active_from IS NULL OR v.active_from <= ?1) AND (v.active_to IS NULL OR v.active_to >= ?1)`,
    ).bind(today),
    // every reading of the last 30 days: newest one per vehicle + the change per day
    env.DB.prepare(
      returns
        ? `SELECT vehicle_id AS v, inspect_date AS d, 0 AS ev, mileage AS m FROM vehicle_inspections WHERE inspect_date >= ?1
           UNION ALL
           SELECT t.vehicle_id, t.activity_date, 1, r.mileage FROM trip_return_mileages r
             JOIN trip_activities t ON t.id = r.trip_activity_id WHERE t.activity_date >= ?1`
        : `SELECT vehicle_id AS v, inspect_date AS d, 0 AS ev, mileage AS m FROM vehicle_inspections WHERE inspect_date >= ?1`,
    ).bind(since),
    env.DB.prepare(
      `SELECT id, vehicle_id, item_code, done_date, mileage, note, created_at FROM maintenance_records
       ORDER BY done_date DESC, mileage DESC LIMIT 2000`,
    ),
  ]);
  type Reading = { v: string; d: string; ev: number; m: number };
  const byV = new Map<string, Reading[]>();
  for (const r of recent.results as Reading[]) (byV.get(r.v) ?? byV.set(r.v, []).get(r.v)!).push(r);
  const later = (a: Reading, b: Reading) => (a.d !== b.d ? a.d > b.d : a.ev > b.ev);

  const out = (vehicles.results as { id: string; plate: string; type: string; d: string | null; m: number | null }[]).map((v) => {
    const list = byV.get(v.id) ?? [];
    let newest: Reading | null = v.d && v.m !== null ? { v: v.id, d: v.d, ev: 0, m: v.m } : null;
    let oldest: Reading | null = null;
    for (const r of list) {
      if (!newest || later(r, newest)) newest = r;
      if (!oldest || later(oldest, r)) oldest = r;
    }
    // km a day over the last 30 days: needs readings at least 5 days apart, and no odometer going backwards
    let perDay: number | null = null;
    if (newest && oldest && newest.m >= oldest.m) {
      const days = (Date.parse(newest.d) - Date.parse(oldest.d)) / 86400_000;
      if (days >= 5) perDay = Math.round((newest.m - oldest.m) / days);
    }
    return { id: v.id, plate: v.plate, type: v.type, km: newest?.m ?? null, km_date: newest?.d ?? null, km_per_day: perDay };
  }).sort((a, b) => a.plate.localeCompare(b.plate, 'th'));

  return json({ today, items: items.results, vehicles: out, records: records.results });
}

/** POST /api/admin/maintenance/records */
export async function addMaintenanceRecord({ env, actor, req }: Ctx) {
  requireFeature(env);
  requireRole(actor, 'admin');
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) throw bad('ข้อมูลไม่ถูกต้อง');
  const vehicleId = str(b.vehicle_id, 'รถ', 64, { required: true });
  const code = str(b.item_code, 'รายการ', 20, { required: true });
  if (!isDate(b.done_date)) throw bad('วันที่ทำไม่ถูกต้อง');
  const done = b.done_date;
  if (done > todayTH()) throw bad('วันที่ทำต้องไม่เกินวันนี้');
  const mileage = int(b.mileage, 'เลขไมล์', 0, 9_999_999);
  const note = str(b.note, 'หมายเหตุ', 200) || null;

  const [veh, item] = await env.DB.batch([
    env.DB.prepare(`SELECT plate FROM vehicles WHERE id = ?1`).bind(vehicleId),
    env.DB.prepare(`SELECT name FROM maintenance_items WHERE code = ?1 AND active = 1`).bind(code),
  ]);
  const plate = (veh.results[0] as { plate: string } | undefined)?.plate;
  if (!plate) throw notFound('ไม่พบรถคันนี้');
  if (!item.results.length) throw bad('ไม่มีรายการซ่อมบำรุงนี้');

  // one record per vehicle + item + day: a second tap / double click is refused (one statement, so two requests at once cannot both get in)
  const row = await env.DB.prepare(
    `INSERT INTO maintenance_records (vehicle_id, item_code, done_date, mileage, note, created_by)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
      WHERE NOT EXISTS (SELECT 1 FROM maintenance_records WHERE vehicle_id = ?1 AND item_code = ?2 AND done_date = ?3)
     RETURNING id`,
  ).bind(vehicleId, code, done, mileage, note, actor.id).first<{ id: string }>();
  if (!row) throw conflict('บันทึกนี้มีแล้ว (รถ รายการ และวันที่เดียวกัน) ถ้าเลขไมล์ผิด ให้ลบในประวัติก่อนแล้วบันทึกใหม่');
  await audit(env, actor, 'create', 'maintenance_records', row!.id, { plate, item_code: code, done_date: done, mileage }).run();
  return json({ id: row!.id }, 201);
}

/** DELETE /api/admin/maintenance/records/:id */
export async function deleteMaintenanceRecord({ env, actor, params }: Ctx) {
  requireFeature(env);
  requireRole(actor, 'admin');
  const id = params[0];
  if (!/^[0-9a-f]{32}$/.test(id)) throw notFound('ไม่พบบันทึกนี้');
  const cur = await env.DB.prepare(
    `SELECT r.item_code, r.done_date, r.mileage, v.plate FROM maintenance_records r JOIN vehicles v ON v.id = r.vehicle_id WHERE r.id = ?1`,
  ).bind(id).first<{ item_code: string; done_date: string; mileage: number; plate: string }>();
  if (!cur) throw notFound('ไม่พบบันทึกนี้');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM maintenance_records WHERE id = ?1`).bind(id),
    audit(env, actor, 'delete', 'maintenance_records', id, cur),
  ]);
  return json({ ok: true });
}

/** PUT /api/admin/maintenance/items/:code */
export async function putMaintenanceItem({ env, actor, req, params }: Ctx) {
  requireFeature(env);
  requireRole(actor, 'admin');
  const code = params[0];
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) throw bad('ข้อมูลไม่ถูกต้อง');
  const interval = int(b.interval_km, 'ระยะทุก', 500, 500_000);
  const warn = int(b.warn_km, 'เตือนก่อน', 0, 100_000);
  if (warn >= interval) throw bad('ระยะเตือนก่อนต้องน้อยกว่าระยะที่ต้องทำ');
  const cur = await env.DB.prepare(`SELECT interval_km, warn_km FROM maintenance_items WHERE code = ?1`).bind(code)
    .first<{ interval_km: number; warn_km: number }>();
  if (!cur) throw notFound('ไม่พบรายการนี้');
  await env.DB.batch([
    env.DB.prepare(`UPDATE maintenance_items SET interval_km = ?2, warn_km = ?3 WHERE code = ?1`).bind(code, interval, warn),
    audit(env, actor, 'update', 'maintenance_items', code, { from: cur, to: { interval_km: interval, warn_km: warn } }),
  ]);
  return json({ ok: true });
}
