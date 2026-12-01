/**
 * "ส่งมอบเงินที่สาขา" (trip_money_handovers, migration 0032) — a time stamp on the work day of a vehicle.
 *
 *   GET    /api/trip-activities/:id/money    the stamp of that work day (or null)
 *   POST   /api/trip-activities/:id/money    stamp now (server time) — once per work day
 *   DELETE /api/trip-activities/:id/money    "กดผิด": remove the stamp so it can be pressed again
 *
 * Rules (same team rule as the vehicle check / the work clock):
 *   - staff accounts stamp; the vehicle's team that day (or whoever started the work clock)
 *   - only today's work day; the work must have been started ("เริ่มการทำงาน") — it may already be ended
 *   - the time is the server's, never the phone's
 * Hidden unless the Worker var FEATURE_MONEY_HANDOVER is "1" (every route answers 404 otherwise).
 *
 * "ถึงสาขา" (trip_branch_arrivals, migration 0036): the same stamp for the time the team arrived at the branch,
 *   GET / POST / DELETE /api/trip-activities/:id/arrive  → { arrive: { arrived_at, time, by } | null }
 */
import { requireStaff, type Actor } from './auth';
import { bad, conflict, json, notFound } from './http';
import { assertMyCheck, audit, type CheckOwner, type Ctx, type Env } from './routes';
import { todayTH } from './validate';

function requireFeature(env: Env) {
  if (env.FEATURE_MONEY_HANDOVER !== '1') throw notFound('ไม่พบ API นี้');
}

type TripCtx = CheckOwner & { id: string; activity_date: string; plate: string; trip_by: string | null; work_started_at: string | null };

async function tripCtx(env: Env, actor: Actor, idIn: string, change: boolean): Promise<TripCtx> {
  const id = decodeURIComponent(idIn);
  if (!/^[0-9A-Za-z-]{1,64}$/.test(id)) throw notFound('ไม่พบบันทึกนี้');
  const t = await env.DB.prepare(
    `SELECT t.id, t.activity_date, t.work_started_at, t.created_by AS trip_by, v.plate,
            vi.created_by, coalesce(vi.dman_id, t.dman_id) AS dman_id, vi.helper1_id, vi.helper2_id
       FROM trip_activities t JOIN vehicles v ON v.id = t.vehicle_id
       LEFT JOIN vehicle_inspections vi ON vi.id = t.vehicle_inspection_id
      WHERE t.id = ?1`,
  ).bind(id).first<TripCtx>();
  if (!t) throw notFound('ไม่พบบันทึกการทำงานนี้');
  // whoever started the clock, or the vehicle's team (admins may read)
  if (t.trip_by !== actor.id) assertMyCheck(actor, t, t.plate);
  if (change) {
    requireStaff(actor);
    if (t.activity_date !== todayTH()) throw bad('บันทึกได้เฉพาะงานของวันนี้');
    if (!t.work_started_at) throw bad('ยังไม่ได้เริ่มการทำงาน');
  }
  return t;
}

const thaiTime = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(11, 16);

async function readStamp(env: Env, tripId: string) {
  const r = await env.DB.prepare(
    `SELECT m.handed_at, m.handed_by, coalesce(nullif(u.display_name, ''), e.name) AS by_name
       FROM trip_money_handovers m
       LEFT JOIN users u ON u.id = m.handed_by
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE m.trip_activity_id = ?1`,
  ).bind(tripId).first<{ handed_at: string; handed_by: string | null; by_name: string | null }>();
  return r ? { handed_at: r.handed_at, time: thaiTime(r.handed_at), by: r.by_name || r.handed_by || '' } : null;
}

export async function getMoneyHandover({ env, actor, params }: Ctx) {
  requireFeature(env);
  const t = await tripCtx(env, actor, params[0], false);
  return json({ money: await readStamp(env, t.id) });
}

export async function stampMoneyHandover({ env, actor, params }: Ctx) {
  requireFeature(env);
  const t = await tripCtx(env, actor, params[0], true);
  const now = new Date().toISOString();
  const res = await env.DB.prepare(
    `INSERT INTO trip_money_handovers (trip_activity_id, handed_at, handed_by) VALUES (?1, ?2, ?3)
     ON CONFLICT (trip_activity_id) DO NOTHING`,
  ).bind(t.id, now, actor.id).run();
  if (!res.meta.changes) {
    const cur = await readStamp(env, t.id);
    throw conflict(`บันทึกส่งมอบเงินไปแล้วเมื่อ ${cur?.time ?? ''} น.`);
  }
  await audit(env, actor, 'create', 'trip_money_handovers', t.id, { handed_at: now }).run();
  return json({ money: await readStamp(env, t.id) });
}

export async function undoMoneyHandover({ env, actor, params }: Ctx) {
  requireFeature(env);
  const t = await tripCtx(env, actor, params[0], true);
  const cur = await readStamp(env, t.id);
  if (!cur) throw notFound('ยังไม่ได้บันทึกส่งมอบเงิน');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM trip_money_handovers WHERE trip_activity_id = ?1`).bind(t.id),
    audit(env, actor, 'delete', 'trip_money_handovers', t.id, { handed_at: cur.handed_at }),
  ]);
  return json({ money: null });
}

/* ---------------- ถึงสาขา (trip_branch_arrivals, migration 0036) ---------------- */
function requireArrival(env: Env) {
  requireFeature(env);
  if (env.FEATURE_BRANCH_ARRIVAL !== '1') throw notFound('ไม่พบ API นี้');
}

async function readArrival(env: Env, tripId: string) {
  const r = await env.DB.prepare(
    `SELECT a.arrived_at, a.arrived_by, coalesce(nullif(u.display_name, ''), e.name) AS by_name
       FROM trip_branch_arrivals a
       LEFT JOIN users u ON u.id = a.arrived_by
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE a.trip_activity_id = ?1`,
  ).bind(tripId).first<{ arrived_at: string; arrived_by: string | null; by_name: string | null }>();
  return r ? { arrived_at: r.arrived_at, time: thaiTime(r.arrived_at), by: r.by_name || r.arrived_by || '' } : null;
}

export async function getBranchArrival({ env, actor, params }: Ctx) {
  requireArrival(env);
  const t = await tripCtx(env, actor, params[0], false);
  return json({ arrive: await readArrival(env, t.id) });
}

export async function stampBranchArrival({ env, actor, params }: Ctx) {
  requireArrival(env);
  const t = await tripCtx(env, actor, params[0], true);
  const now = new Date().toISOString();
  const res = await env.DB.prepare(
    `INSERT INTO trip_branch_arrivals (trip_activity_id, arrived_at, arrived_by) VALUES (?1, ?2, ?3)
     ON CONFLICT (trip_activity_id) DO NOTHING`,
  ).bind(t.id, now, actor.id).run();
  if (!res.meta.changes) {
    const cur = await readArrival(env, t.id);
    throw conflict(`บันทึกเวลาถึงสาขาไปแล้วเมื่อ ${cur?.time ?? ''} น.`);
  }
  await audit(env, actor, 'create', 'trip_branch_arrivals', t.id, { arrived_at: now }).run();
  return json({ arrive: await readArrival(env, t.id) });
}

export async function undoBranchArrival({ env, actor, params }: Ctx) {
  requireArrival(env);
  const t = await tripCtx(env, actor, params[0], true);
  const cur = await readArrival(env, t.id);
  if (!cur) throw notFound('ยังไม่ได้บันทึกเวลาถึงสาขา');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM trip_branch_arrivals WHERE trip_activity_id = ?1`).bind(t.id),
    audit(env, actor, 'delete', 'trip_branch_arrivals', t.id, { arrived_at: cur.arrived_at }),
  ]);
  return json({ arrive: null });
}
