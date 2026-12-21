/**
 * LINE bot (LINE Official Account, Messaging API) — Pre-Trip results in a LINE group.
 *   POST /api/line/webhook        LINE calls this; checked by X-Line-Signature (LINE_CHANNEL_SECRET)
 *   cron 09:30 (Thai time)         sends the day's Pre-Trip summary (as /เช็ครถ) to every group in LINE_GROUP_IDS
 *   cron 20:00 (Thai time)         sends the day's work times (as /เช็คงาน) to the same groups
 * Commands (only in a group / chat listed in LINE_GROUP_IDS):
 *   /เช็ครถ          today's summary (counts + every vehicle, problems first)
 *   /รถ <ทะเบียน>     one vehicle: ตรวจรถ / PPE / ใบขับขี่ (text only, no photos)
 *   /เช็คงาน (/งาน)   the work day of every vehicle: ออกจากสาขา, ร้านแรก, ร้านสุดท้าย, ถึงสาขา, ส่งเงิน, ปิดงาน
 *   /exe [ทะเบียน]   execution in the stores: every vehicle (table) or one vehicle (a card per store)
 *   /ไอดีกลุ่ม        answers in any group: the id to put in LINE_GROUP_IDS
 * No pushes on Sundays (day off); commands still answer.
 * Replies to a command are free; the 09:30 and 20:00 pushes use the LINE OA message quota.
 * Off (404) until LINE_CHANNEL_SECRET and LINE_CHANNEL_ACCESS_TOKEN are set (wrangler secret put … --env staging).
 * Reads only: nothing here writes to D1.
 * LINE_API_URL (local tests only) sends the messages to another address instead of LINE.
 */
import type { Env } from './routes';
import { todayTH } from './validate';

const LICENSE_WARN_DAYS = 60;
const API = 'https://api.line.me/v2/bot/message';

export const lineOn = (env: Env) => !!(env.LINE_CHANNEL_SECRET && env.LINE_CHANNEL_ACCESS_TOKEN);
const allowed = (env: Env, id: string) => (env.LINE_GROUP_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean).includes(id);

/* ---------------- signatures ---------------- */

const enc = new TextEncoder();
async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* ---------------- the day's data ---------------- */

type Mark = 'ok' | 'bad' | 'wait' | 'none';
interface Line { text: string; mark: Mark }
interface Row { mark: Mark; status: string; lines: Line[] }
interface Defect { no: number; name: string; note: string }
interface Truck {
  plate: string; plateKey: string; time: string; dman: string; helpers: string[];
  approved: boolean; rejected: boolean; rejectReason: string;
  car: Row; ppe: Row; lic: Row; defects: Defect[];
  /** pass / fail / reject / part (not every item checked yet) */
  kind: 'pass' | 'fail' | 'reject' | 'part';
}
interface Day { date: string; trucks: Truck[]; notChecked: string[] }

const keyOf = (p: string) => p.replace(/[\s.-]/g, '').toUpperCase();
const thDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const mon = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][m - 1];
  return `${d} ${mon} ${y + 543}`;
};
const nowHM = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(11, 16);

/** one D1 batch: that day's checks, results, PPE, crew names, D-Man licences, vehicles in use */
async function loadDay(env: Env, date: string): Promise<Day> {
  const day = `(SELECT id FROM vehicle_inspections WHERE inspect_date = ?1)`;
  const [checks, results, items, ppe, ppeItems, names, lic, vehicles] = await env.DB.batch([
    env.DB.prepare(
      `SELECT vi.id, vi.vehicle_id AS v, vi.inspect_time AS t, v.plate, vi.dman_id AS d, vi.helper1_id AS h1, vi.helper2_id AS h2,
              vi.approved_at AS ok, vi.rejected_at AS rej, vi.reject_reason AS why
       FROM vehicle_inspections vi JOIN vehicles v ON v.id = vi.vehicle_id WHERE vi.inspect_date = ?1`,
    ).bind(date),
    env.DB.prepare(
      `SELECT inspection_id AS i, item_no AS n, result AS r, remark AS m
       FROM vehicle_inspection_results WHERE inspection_id IN ${day}`,
    ).bind(date),
    env.DB.prepare(`SELECT item_no AS n, name, active FROM check_items`),
    env.DB.prepare(
      `SELECT p.employee_id AS e, p.vehicle_id AS v, r.ppe_code AS c, r.result AS r
       FROM ppe_inspections p LEFT JOIN ppe_inspection_results r ON r.ppe_inspection_id = p.id
       WHERE p.inspect_date = ?1`,
    ).bind(date),
    env.DB.prepare(`SELECT code, name FROM ppe_items`),
    env.DB.prepare(
      `SELECT id, name FROM employees WHERE id IN (
         SELECT dman_id FROM vehicle_inspections WHERE inspect_date = ?1
         UNION SELECT helper1_id FROM vehicle_inspections WHERE inspect_date = ?1
         UNION SELECT helper2_id FROM vehicle_inspections WHERE inspect_date = ?1)`,
    ).bind(date),
    env.DB.prepare(
      `SELECT u.employee_id AS e, l.expiry_date AS x, l.lifetime AS life
       FROM driver_licenses l JOIN users u ON u.id = l.user_id
       WHERE l.replaced_at IS NULL AND u.active = 1
         AND u.employee_id IN (SELECT dman_id FROM vehicle_inspections WHERE inspect_date = ?1)`,
    ).bind(date),
    env.DB.prepare(
      `SELECT plate FROM vehicles WHERE active = 1
         AND (active_from IS NULL OR active_from <= ?1) AND (active_to IS NULL OR active_to >= ?1)`,
    ).bind(date),
  ]);
  type C = { id: string; v: string; t: string | null; plate: string; d: string; h1: string | null; h2: string | null; ok: string | null; rej: string | null; why: string | null };
  const itemRows = items.results as { n: number; name: string; active: number }[];
  const itemName = new Map(itemRows.map((x) => [x.n, x.name]));
  const total = itemRows.filter((x) => x.active === 1).length;
  const byCheck = new Map<string, { n: number; r: number; m: string }[]>();
  for (const x of results.results as { i: string; n: number; r: number; m: string }[]) {
    (byCheck.get(x.i) ?? byCheck.set(x.i, []).get(x.i)!).push(x);
  }
  const ppeName = new Map((ppeItems.results as { code: string; name: string }[]).map((x) => [x.code, x.name]));
  const ppeOf = new Map<string, { checked: boolean; missing: string[] }>();
  for (const x of ppe.results as { e: string; v: string | null; c: string | null; r: number | null }[]) {
    const k = `${x.v}|${x.e}`;
    const v = ppeOf.get(k) ?? ppeOf.set(k, { checked: true, missing: [] }).get(k)!;
    if (x.r === 2 && x.c) v.missing.push(ppeName.get(x.c) ?? x.c);
  }
  const nameOf = new Map((names.results as { id: string; name: string }[]).map((x) => [x.id, x.name || x.id]));
  const who = (id: string) => nameOf.get(id) ?? id;
  const licOf = new Map((lic.results as { e: string; x: string | null; life: number }[]).map((x) => [x.e, x]));

  const trucks = (checks.results as C[]).map((c): Truck => {
    const list = byCheck.get(c.id) ?? [];
    const defects = list.filter((x) => x.r === 2).sort((a, b) => a.n - b.n)
      .map((x) => ({ no: x.n, name: itemName.get(x.n) ?? '', note: x.m ?? '' }));
    const short = list.length < total;
    const carLines: Line[] = defects.map((f) => ({ text: `ข้อ ${f.no} ${f.name}${f.note ? ` · ${f.note}` : ''}`, mark: 'bad' }));
    if (short) carLines.push({ text: `ยังไม่ได้ตรวจอีก ${total - list.length} ข้อ`, mark: 'wait' });
    const car: Row = defects.length ? { mark: 'bad', status: `ไม่ผ่าน ${defects.length} ข้อ`, lines: carLines }
      : short ? { mark: 'wait', status: `ตรวจแล้ว ${list.length}/${total} ข้อ`, lines: carLines }
      : { mark: 'ok', status: `ผ่านครบ ${total} ข้อ`, lines: [] };

    const crew = [c.d, c.h1, c.h2].filter((x): x is string => !!x);
    const ppeLines: Line[] = [];
    let missingPeople = 0, waitingPeople = 0;
    for (const id of crew) {
      const q = ppeOf.get(`${c.v}|${id}`);
      if (!q) { waitingPeople++; ppeLines.push({ text: `${who(id)} ยังไม่ได้ตรวจ PPE`, mark: 'wait' }); continue; }
      if (!q.missing.length) continue;
      missingPeople++;
      ppeLines.push({ text: `${who(id)} ไม่มี${q.missing.join(', ')}`, mark: 'bad' });
    }
    const ppeRow: Row = missingPeople ? { mark: 'bad', status: `ไม่ครบ ${missingPeople} คน`, lines: ppeLines }
      : waitingPeople ? { mark: 'wait', status: `ยังไม่ตรวจ ${waitingPeople} คน`, lines: ppeLines }
      : { mark: 'ok', status: `ครบ ${crew.length} คน`, lines: [] };

    const l = licOf.get(c.d);
    let licRow: Row;
    if (!l) licRow = { mark: 'none', status: 'ไม่มีข้อมูล', lines: [{ text: 'D-Man ยังไม่ได้ส่งใบขับขี่เข้าระบบ', mark: 'none' }] };
    else if (l.life === 1 || !l.x) licRow = { mark: 'ok', status: 'ตลอดชีพ', lines: [] };
    else {
      const days = Math.round((Date.parse(l.x) - Date.parse(date)) / 86400_000);
      licRow = days < 0 ? { mark: 'bad', status: 'หมดอายุ', lines: [{ text: `หมดอายุเมื่อ ${thDate(l.x)}`, mark: 'bad' }] }
        : days <= LICENSE_WARN_DAYS ? { mark: 'ok', status: `ใช้ได้ถึง ${thDate(l.x)}`, lines: [{ text: `อีก ${days} วันหมดอายุ`, mark: 'wait' }] }
        : { mark: 'ok', status: `ใช้ได้ถึง ${thDate(l.x)}`, lines: [] };
    }
    const anyBad = [car.mark, ppeRow.mark, licRow.mark].includes('bad');
    const kind = c.rej ? 'reject' : anyBad ? 'fail' : car.mark === 'wait' || ppeRow.mark === 'wait' ? 'part' : 'pass';
    return {
      plate: c.plate, plateKey: keyOf(c.plate), time: (c.t ?? '').slice(0, 5), dman: who(c.d), helpers: crew.slice(1).map(who),
      approved: !!c.ok, rejected: !!c.rej, rejectReason: c.why ?? '', car, ppe: ppeRow, lic: licRow, defects, kind,
    };
  });
  const done = new Set(trucks.map((t) => t.plate));
  const notChecked = (vehicles.results as { plate: string }[]).map((v) => v.plate).filter((p) => !done.has(p)).sort((a, b) => a.localeCompare(b, 'th'));
  return { date, trucks, notChecked };
}

/* ---------------- LINE Flex messages ---------------- */

const C = { ink: '#171717', soft: '#525252', faint: '#8a8a8a', line: '#e7e5e4', red: '#c8102e', dark: '#7f1d1d', green: '#15803d', amber: '#b45309', grey: '#a3a3a3' };
const TONE: Record<Mark, string> = { ok: C.green, bad: C.red, wait: C.amber, none: C.grey };
const SIGN: Record<Mark, string> = { ok: '✓', bad: '✕', wait: '!', none: '–' };
type Flex = Record<string, unknown>;
const txt = (text: string, o: Flex = {}): Flex => ({ type: 'text', text: text || ' ', wrap: true, color: C.ink, size: 'sm', ...o });
const box = (layout: 'vertical' | 'horizontal' | 'baseline', contents: Flex[], o: Flex = {}): Flex => ({ type: 'box', layout, contents, ...o });
const sep = (): Flex => ({ type: 'separator', margin: 'lg', color: C.line });

/**
 * A LINE bubble may be at most 30 KB (Thai letters are 3 bytes each) and one reply / push carries at most 5 messages.
 * The rows are spread over as many boxes as they need ("หน้า 1/2" in the title); past 5 boxes the rest are counted.
 */
const BUBBLE_BYTES = 27_000, MAX_BUBBLES = 5;
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
function pages(alt: string, header: (page: string) => Flex, footer: Flex, top: Flex[], rows: Flex[], repeat: Flex[] = [], pad = '16px',
  more = (n: number) => `และอีก ${n} คัน พิมพ์ /รถ ตามด้วยทะเบียนเพื่อดู`): Flex[] {
  const base = bytes(header(' · หน้า 5/5')) + bytes(footer) + bytes(repeat) + 300;
  const out: Flex[][] = [[...top]];
  let size = base + bytes(top), left = 0;
  for (let i = 0; i < rows.length; i++) {
    const n = bytes(rows[i]);
    if (size + n > BUBBLE_BYTES && out[out.length - 1].length) {
      if (out.length === MAX_BUBBLES) { left = rows.length - i; break; }
      out.push([]);
      size = base;
    }
    out[out.length - 1].push(rows[i]);
    size += n;
  }
  if (left) out[out.length - 1].push(txt(more(left), { size: 'xs', color: C.faint, margin: 'lg', offsetStart: pad === '0px' ? '12px' : undefined }));
  if (repeat.length) for (const page of out) page.splice(page === out[0] ? top.length : 0, 0, ...repeat);
  return out.map((body, i) => ({
    type: 'flex', altText: alt,
    contents: {
      type: 'bubble', size: 'giga',
      header: header(out.length > 1 ? ` · หน้า ${i + 1}/${out.length}` : ''),
      body: box('vertical', body, { paddingAll: pad }),
      footer,
    },
  }));
}

/**
 * /เช็ครถ and the 09:30 push: one table (user's layout 2026-12-21), a row per vehicle.
 *   ตรวจรถ = the D-Man's vehicle check (ผ่าน / ไม่ผ่าน / ไม่ครบ), PPE = the crew's PPE checks (ผ่าน / ไม่ผ่าน / ยังไม่ครบ),
 *   ผล = the admin's decision only: อนุมัติ → ผ่าน, ไม่อนุมัติ → ไม่ผ่าน, not decided yet → ยังไม่อนุมัติ; no check sent → ยังไม่ส่ง.
 * Order: ยังไม่ส่ง, ไม่ผ่าน, ยังไม่อนุมัติ, ผ่าน; each by plate.
 */
type Verdict = 'pass' | 'fail' | 'wait';
const verdict = (t: Truck): Verdict => (t.approved ? 'pass' : t.rejected ? 'fail' : 'wait');
function summaryMessage(d: Day, when: string): Flex[] {
  const byPlate = (a: { plate: string }, b: { plate: string }) => a.plate.localeCompare(b.plate, 'th');
  const of = (v: Verdict) => d.trucks.filter((t) => verdict(t) === v).sort(byPlate);
  const pass = of('pass'), fail = of('fail'), wait = of('wait'), unsent = d.notChecked;

  const stat = (num: number, label: string, color: string): Flex => box('vertical', [
    txt(String(num), { size: 'xxl', weight: 'bold', color, align: 'center', wrap: false }),
    txt(label, { size: 'xs', color: C.soft, align: 'center' }),
  ], { flex: 1 });
  const top: Flex[] = [box('horizontal', [stat(pass.length, 'ผ่าน', C.green), stat(fail.length, 'ไม่ผ่าน', C.red),
    stat(wait.length, 'ยังไม่อนุมัติ', C.amber), stat(unsent.length, 'ยังไม่ส่ง', C.grey)], { paddingAll: '12px' })];
  // vehicles to chase before they leave: not sent, not passed by the admin, not decided yet
  const chase: string[] = [];
  if (unsent.length) chase.push(`ยังไม่ส่ง: ${unsent.join(', ')}`);
  if (fail.length) chase.push(`ไม่ผ่าน: ${fail.map((t) => t.plate).join(', ')}`);
  if (wait.length) chase.push(`ยังไม่อนุมัติ: ${wait.map((t) => t.plate).join(', ')}`);
  if (chase.length) top.push(box('vertical', [box('vertical', [
    txt(`ต้องตามก่อนออกรถ ${unsent.length + fail.length + wait.length} คัน`, { size: 'xs', weight: 'bold', color: C.dark }),
    txt(chase.join(' · '), { size: 'xs', color: C.red, margin: 'xs' }),
  ], { backgroundColor: '#fdf2f2', cornerRadius: '10px', paddingAll: '10px' })], { paddingStart: '12px', paddingEnd: '12px', paddingBottom: '12px' }));

  // only the keys LINE needs, so a whole branch fits in one box
  const t = (text: string, o: Flex = {}): Flex => ({ type: 'text', text, size: 'xs', align: 'center', ...o });
  const cell = (flex: number, contents: Flex[]): Flex => ({ type: 'box', layout: 'vertical', flex, justifyContent: 'center', contents });
  const row = (contents: Flex[], bg?: string): Flex => ({ type: 'box', layout: 'horizontal', spacing: 'xs', paddingAll: '8px', contents, ...(bg ? { backgroundColor: bg } : {}) });
  const pill = (text: string, color: string, bg: string): Flex => ({ type: 'box', layout: 'vertical', backgroundColor: bg, cornerRadius: '10px', paddingTop: '3px', paddingBottom: '3px', contents: [t(text, { size: 'xxs', color, weight: 'bold' })] });
  const head = row([
    cell(4, [t('รถ', { weight: 'bold', color: '#1e3a5f', align: 'start' })]),
    cell(3, [t('ตรวจรถ', { weight: 'bold', color: '#1e3a5f' })]),
    cell(3, [t('PPE', { weight: 'bold', color: '#1e3a5f' })]),
    cell(4, [t('ผล', { weight: 'bold', color: '#1e3a5f' })]),
  ], '#e7ecf3');
  const word = (m: Mark, wait: string): Flex => m === 'ok' ? t('ผ่าน') : m === 'bad' ? t('ไม่ผ่าน', { color: C.red }) : t(wait, { color: C.amber });
  const RESULT: Record<Verdict, Flex> = {
    pass: pill('ผ่าน', C.green, '#dcfce7'), fail: pill('ไม่ผ่าน', C.red, '#fee2e2'), wait: pill('ยังไม่อนุมัติ', C.amber, '#fef3c7'),
  };
  const rows: Flex[] = [];
  const line = (plate: string, car: Flex, ppe: Flex, res: Flex) => rows.push(row([
    cell(4, [t(plate, { size: 'sm', weight: 'bold', align: 'start' })]), cell(3, [car]), cell(3, [ppe]), cell(4, [res]),
  ], rows.length % 2 ? '#fafafa' : undefined));
  for (const p of unsent) line(p, t('–', { color: C.grey }), t('–', { color: C.grey }), pill('ยังไม่ส่ง', C.soft, '#f5f5f4'));
  for (const x of [...fail, ...wait, ...pass]) line(x.plate, word(x.car.mark, 'ไม่ครบ'), word(x.ppe.mark, 'ยังไม่ครบ'), RESULT[verdict(x)]);
  if (!rows.length) top.push(txt('วันนี้ยังไม่มีข้อมูล', { color: C.faint, margin: 'lg', align: 'center' }));

  const alt = `สรุป Pre-Trip ${thDate(d.date)}: ผ่าน ${pass.length} · ไม่ผ่าน ${fail.length} · ยังไม่อนุมัติ ${wait.length} · ยังไม่ส่ง ${unsent.length}`;
  return pages(alt, (page) => box('vertical', [
    txt(`สรุป Pre-Trip${page}`, { weight: 'bold', size: 'lg', color: '#ffffff' }),
    txt(when ? `${thDate(d.date)} · ข้อมูล ณ ${when} น.` : thDate(d.date), { size: 'xs', color: '#ffffffcc' }),
  ], { backgroundColor: C.green, paddingAll: '16px' }),
  box('vertical', [txt('ตรวจรถ / PPE = ผลที่ทีมตรวจ · ผล = หัวหน้าอนุมัติหรือไม่ · พิมพ์ /รถ ตามด้วยทะเบียนเพื่อดูรายละเอียด', { size: 'xxs', color: C.faint })], { paddingAll: '12px' }),
  top, rows, rows.length ? [head] : [], '0px');
}

function truckMessage(d: Day, t: Truck): Flex {
  const res: Mark = t.kind === 'pass' ? 'ok' : t.kind === 'part' ? 'wait' : 'bad';
  const word = t.rejected ? 'ตีกลับ' : res === 'bad' ? 'ไม่ผ่าน' : res === 'wait' ? 'รอตรวจ' : 'ผ่าน';
  const head = t.rejected ? C.dark : TONE[res];
  const row = (title: string, r: Row): Flex => box('vertical', [
    box('horizontal', [
      box('vertical', [txt(SIGN[r.mark], { color: '#ffffff', weight: 'bold', align: 'center', gravity: 'center', size: 'sm', wrap: false })],
        { width: '24px', height: '24px', cornerRadius: '12px', backgroundColor: TONE[r.mark], justifyContent: 'center', flex: 0 }),
      txt(title, { weight: 'bold', size: 'md', flex: 3, gravity: 'center', margin: 'md', wrap: false }),
      txt(r.status, { size: 'sm', color: TONE[r.mark], align: 'end', gravity: 'center', flex: 5, weight: 'bold' }),
    ], { alignItems: 'center' }),
    ...r.lines.map((l) => txt(`• ${l.text}`, { size: 'xs', color: l.mark === 'none' ? C.soft : TONE[l.mark], margin: 'sm', offsetStart: '36px' })),
  ], { margin: 'lg' });
  const body: Flex[] = [
    box('horizontal', [
      box('vertical', [txt('D-Man', { size: 'xxs', color: C.faint }), txt(t.dman, { weight: 'bold' })], { flex: 1 }),
      box('vertical', [txt('ผู้ช่วย', { size: 'xxs', color: C.faint }), txt(t.helpers.join(', ') || '–', { weight: 'bold' })], { flex: 1 }),
    ]),
    sep(), row('ตรวจรถ', t.car), sep(), row('PPE', t.ppe), sep(), row('ใบขับขี่', t.lic),
  ];
  if (t.rejected && t.rejectReason) body.push(sep(), txt(`เหตุผลที่ตีกลับ: ${t.rejectReason}`, { size: 'sm', color: C.dark, margin: 'lg' }));
  const approval = t.approved ? 'อนุมัติแล้ว' : t.rejected ? 'ตีกลับ ให้ทีมแก้แล้วส่งใหม่' : 'รออนุมัติ';
  return {
    type: 'flex', altText: `Pre-Trip ${t.plate}: ${word}`,
    contents: {
      type: 'bubble', size: 'giga',
      header: box('horizontal', [
        box('vertical', [
          txt(`Pre-Trip · ${thDate(d.date)}${t.time ? ` · ตรวจ ${t.time} น.` : ''}`, { size: 'xxs', color: '#ffffffdd' }),
          txt(t.plate, { size: '3xl', weight: 'bold', color: '#ffffff', wrap: false }),
        ], { flex: 3 }),
        box('vertical', [txt(word, { weight: 'bold', color: head, align: 'center', wrap: false })],
          { backgroundColor: '#ffffff', cornerRadius: '20px', paddingAll: '8px', flex: 2, justifyContent: 'center' }),
      ], { backgroundColor: head, paddingAll: '16px', alignItems: 'center', spacing: 'md' }),
      body: box('vertical', body, { paddingAll: '16px' }),
      footer: box('vertical', [txt(`สถานะในระบบ: ${approval}`, { size: 'xxs', color: C.faint })], { paddingAll: '12px' }),
    },
  };
}

/* ---------------- /เช็คงาน: the work day of every vehicle ---------------- */

interface Work {
  plate: string; dman: string;
  start: string | null; end: string | null; arrive: string | null; money: string | null;
  stores: number; cancelled: number; first: string | null; last: string | null; atStore: string | null;
}
interface WorkDay { date: string; work: Work[]; notStarted: string[] }
const thHM = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(11, 16) : null);

/** one D1 batch: that day's work days (with arrival + money stamps), store counts / first / last, vehicles in use */
async function loadWork(env: Env, date: string): Promise<WorkDay> {
  const [trips, stores, vehicles] = await env.DB.batch([
    env.DB.prepare(
      `SELECT t.vehicle_id AS v, v.plate, coalesce(nullif(e.name, ''), t.dman_id) AS dman,
              t.work_started_at AS s, t.work_ended_at AS e, a.arrived_at AS a, m.handed_at AS m
       FROM trip_activities t JOIN vehicles v ON v.id = t.vehicle_id
       LEFT JOIN employees e ON e.id = t.dman_id
       LEFT JOIN trip_branch_arrivals a ON a.trip_activity_id = t.id
       LEFT JOIN trip_money_handovers m ON m.trip_activity_id = t.id
       WHERE t.activity_date = ?1`,
    ).bind(date),
    // arrival at a store = its store-front photo (as the admin store log); cancelled stores are only counted
    env.DB.prepare(
      `SELECT vehicle_id AS v,
              sum(cancelled_at IS NULL) AS n, sum(cancelled_at IS NOT NULL) AS c,
              min(CASE WHEN cancelled_at IS NULL THEN taken_at END) AS f,
              max(CASE WHEN cancelled_at IS NULL THEN taken_at END) AS l,
              max(CASE WHEN cancelled_at IS NULL AND started_at IS NOT NULL AND ended_at IS NULL THEN started_at END) AS o
       FROM store_photos WHERE photo_date = ?1 GROUP BY vehicle_id`,
    ).bind(date),
    env.DB.prepare(
      `SELECT plate FROM vehicles WHERE active = 1
         AND (active_from IS NULL OR active_from <= ?1) AND (active_to IS NULL OR active_to >= ?1)`,
    ).bind(date),
  ]);
  const st = new Map((stores.results as { v: string; n: number; c: number; f: string | null; l: string | null; o: string | null }[]).map((x) => [x.v, x]));
  const work = (trips.results as { v: string; plate: string; dman: string; s: string | null; e: string | null; a: string | null; m: string | null }[]).map((t): Work => {
    const x = st.get(t.v);
    return {
      plate: t.plate, dman: t.dman, start: thHM(t.s), end: thHM(t.e), arrive: thHM(t.a), money: thHM(t.m),
      stores: x?.n ?? 0, cancelled: x?.c ?? 0, first: thHM(x?.f ?? null), last: thHM(x?.l ?? null), atStore: t.e ? null : thHM(x?.o ?? null),
    };
  });
  const started = new Set(work.map((w) => w.plate));
  const notStarted = (vehicles.results as { plate: string }[]).map((v) => v.plate).filter((p) => !started.has(p)).sort((a, b) => a.localeCompare(b, 'th'));
  return { date, work, notStarted };
}

/** first name only, for the narrow table column */
const shortName = (n: string) => n.replace(/^(นางสาว|นาย|นาง|น\.ส\.)\s*/, '').split(/\s+/)[0] || n;

/** one table for the branch: a row per vehicle, a column per step, the last column = closed time or status */
function workMessage(env: Env, d: WorkDay, when: string): Flex[] {
  const done = d.work.filter((w) => w.end).length, open = d.work.length - done;
  const stat = (num: number, label: string, color: string): Flex => box('vertical', [
    txt(String(num), { size: 'xxl', weight: 'bold', color, align: 'center', wrap: false }),
    txt(label, { size: 'xs', color: C.soft, align: 'center' }),
  ], { flex: 1 });
  const top: Flex[] = [box('horizontal', [stat(done, 'ปิดงานแล้ว', C.green), stat(open, 'ยังไม่ปิดงาน', C.amber), stat(d.notStarted.length, 'ยังไม่เริ่มงาน', C.grey)], { paddingAll: '12px' })];

  const arrival = env.FEATURE_BRANCH_ARRIVAL === '1', money = env.FEATURE_MONEY_HANDOVER === '1';
  const cols: { head: string; at: (w: Work) => string | null }[] = [
    { head: 'ออก\nสาขา', at: (w) => w.start }, { head: 'ร้าน\nแรก', at: (w) => w.first }, { head: 'ร้าน\nสุดท้าย', at: (w) => w.last },
    ...(arrival ? [{ head: 'ถึง\nสาขา', at: (w: Work) => w.arrive }] : []), ...(money ? [{ head: 'ส่ง\nเงิน', at: (w: Work) => w.money }] : []),
  ];
  // only the keys LINE needs (about 1.5 KB a vehicle), so a whole branch fits in one box
  const t = (text: string, o: Flex = {}): Flex => ({ type: 'text', text, size: 'xxs', align: 'center', ...o });
  const cell = (flex: number, contents: Flex[]): Flex => ({ type: 'box', layout: 'vertical', flex, justifyContent: 'center', contents });
  const row = (contents: Flex[], bg?: string): Flex => ({ type: 'box', layout: 'horizontal', spacing: 'xs', paddingAll: '6px', contents, ...(bg ? { backgroundColor: bg } : {}) });
  const pill = (text: string, color: string, bg: string): Flex => ({ type: 'box', layout: 'vertical', backgroundColor: bg, cornerRadius: '10px', paddingTop: '2px', paddingBottom: '2px', contents: [t(text, { color, weight: 'bold' })] });
  const head = row([
    cell(5, [t('รถ / D-Man', { weight: 'bold', color: '#1e3a5f' })]),
    ...cols.map((c) => cell(3, [t(c.head, { weight: 'bold', color: '#1e3a5f', wrap: true })])),
    cell(4, [t('ปิดงาน', { weight: 'bold', color: '#1e3a5f' })]),
  ], '#e7ecf3');

  // still working first, then not started, then closed; each by plate
  const byPlate = (a: string, b: string) => a.localeCompare(b, 'th');
  const openW = d.work.filter((w) => !w.end).sort((a, b) => byPlate(a.plate, b.plate));
  const doneW = d.work.filter((w) => w.end).sort((a, b) => byPlate(a.plate, b.plate));
  const rows: Flex[] = [];
  const line = (plate: string, name: string | null, times: (string | null)[], last: Flex) => rows.push(row([
    cell(5, [t(plate, { size: 'xs', weight: 'bold', align: 'start' }), ...(name ? [t(name, { color: C.soft, align: 'start' })] : [])]),
    ...times.map((x) => cell(3, [t(x ?? '–', x ? {} : { color: C.grey })])),
    cell(4, [last]),
  ], rows.length % 2 ? '#fafafa' : undefined));
  for (const w of openW) line(w.plate, shortName(w.dman), cols.map((c) => c.at(w)), pill('ยังไม่ปิด', C.amber, '#fef3c7'));
  for (const p of d.notStarted) line(p, null, cols.map(() => null), pill('ยังไม่เริ่ม', C.soft, '#f5f5f4'));
  for (const w of doneW) line(w.plate, shortName(w.dman), cols.map((c) => c.at(w)), pill(w.end!, C.green, '#dcfce7'));
  if (!rows.length) top.push(txt('วันนี้ยังไม่มีข้อมูล', { color: C.faint, margin: 'lg', align: 'center' }));

  return pages(`เวลาทำงาน ${thDate(d.date)}: ปิดงานแล้ว ${done} · ยังไม่ปิดงาน ${open} · ยังไม่เริ่มงาน ${d.notStarted.length}`,
    (page) => box('vertical', [
      txt(`เวลาทำงาน${page}`, { weight: 'bold', size: 'lg', color: '#ffffff' }),
      txt(when ? `${thDate(d.date)} · ข้อมูล ณ ${when} น.` : thDate(d.date), { size: 'xs', color: '#ffffffcc' }),
    ], { backgroundColor: '#1e3a5f', paddingAll: '16px' }),
    box('vertical', [txt('ช่องปิดงาน: สีเขียว = เวลาที่ปิดงาน · เวลาร้าน = เวลาถ่ายรูปหน้าร้าน ไม่นับร้านที่ยกเลิก', { size: 'xxs', color: C.faint })], { paddingAll: '12px' }),
    top, rows, rows.length ? [head] : [], '0px');
}

/* ---------------- /exe: execution in the stores ---------------- */

/**
 * /exe = every vehicle's stores (user's layout 2026-12-21, without the per-store chips, the "ร้านที่ข้อมูลไม่ครบ" box
 * and the per-vehicle pill); /exe <ทะเบียน> = one vehicle, a card per store.
 * Data = บันทึกเวลาร้านค้า (store_photos): arrival = store-front photo time, check-in / check-out = the store timer,
 * ลัง = cases, กรวย = store_safety_photos (only when FEATURE_STORE_SAFETY is on), ตู้เย็น / แร็ค = store_equipment_photos
 * before + after. Cancelled stores are left out. There is no "store has no fridge" flag, so no fridge photo = "ไม่มีรูป" (grey).
 * A store is ไม่ครบ when: not checked in / still timing / no cases / no cone photo / only one of before-after.
 */
type Check = 'ok' | 'bad' | 'none';
interface ExeStore {
  no: number; type: string; arrive: string; inAt: string | null; outAt: string | null; minutes: number | null; cases: number | null;
  safety: number | null; fridge: number; rackN: number; fridgeMiss: string; rackMiss: string; bad: boolean;
}
interface ExeTruck { plate: string; plateKey: string; dman: string; stores: ExeStore[] }
interface ExeDay { date: string; trucks: ExeTruck[] }
const STORE_TYPE: Record<string, string> = { wholesale: 'ค้าส่ง', general: 'เบ็ดเตล็ด', restaurant: 'ร้านอาหาร', hotel: 'โรงแรม' };
const hm = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;

async function loadExe(env: Env, date: string): Promise<ExeDay> {
  const day = `(SELECT id FROM store_photos WHERE photo_date = ?1 AND cancelled_at IS NULL)`;
  const [stores, equip, safety, crew] = await env.DB.batch([
    env.DB.prepare(
      `SELECT sp.id, sp.vehicle_id AS v, vh.plate, sp.taken_at AS a, sp.started_at AS s, sp.ended_at AS e, sp.store_type AS ty, sp.cases AS c
       FROM store_photos sp JOIN vehicles vh ON vh.id = sp.vehicle_id
       WHERE sp.photo_date = ?1 AND sp.cancelled_at IS NULL ORDER BY sp.vehicle_id, sp.taken_at`,
    ).bind(date),
    env.DB.prepare(`SELECT store_photo_id AS i, slot FROM store_equipment_photos WHERE store_photo_id IN ${day}`).bind(date),
    env.DB.prepare(`SELECT store_photo_id AS i, count(*) AS n FROM store_safety_photos WHERE store_photo_id IN ${day} GROUP BY store_photo_id`).bind(date),
    env.DB.prepare(
      `SELECT t.vehicle_id AS v, coalesce(nullif(e.name, ''), t.dman_id) AS dman
       FROM trip_activities t LEFT JOIN employees e ON e.id = t.dman_id WHERE t.activity_date = ?1`,
    ).bind(date),
  ]);
  const slots = new Map<string, Set<string>>();
  for (const x of equip.results as { i: string; slot: string }[]) (slots.get(x.i) ?? slots.set(x.i, new Set()).get(x.i)!).add(x.slot);
  const cones = new Map((safety.results as { i: string; n: number }[]).map((x) => [x.i, x.n]));
  const dmanOf = new Map((crew.results as { v: string; dman: string }[]).map((x) => [x.v, x.dman]));
  const safetyOn = env.FEATURE_STORE_SAFETY === '1';
  const pair = (got: Set<string> | undefined, what: string) => {
    const b = !!got?.has(`${what}_before`), a = !!got?.has(`${what}_after`);
    return { n: +b + +a, miss: b && !a ? 'ขาดรูปหลัง' : a && !b ? 'ขาดรูปก่อน' : '' };
  };
  const byV = new Map<string, ExeTruck>();
  for (const r of stores.results as { id: string; v: string; plate: string; a: string; s: string | null; e: string | null; ty: string | null; c: number | null }[]) {
    const t = byV.get(r.v) ?? byV.set(r.v, { plate: r.plate, plateKey: keyOf(r.plate), dman: dmanOf.get(r.v) ?? '', stores: [] }).get(r.v)!;
    const f = pair(slots.get(r.id), 'fridge'), k = pair(slots.get(r.id), 'rack');
    const minutes = r.s && r.e ? (Date.parse(r.e) - Date.parse(r.s)) / 60_000 : null;
    const safetyN = safetyOn ? cones.get(r.id) ?? 0 : null;
    t.stores.push({
      no: t.stores.length + 1, type: r.ty ? STORE_TYPE[r.ty] ?? r.ty : '', arrive: thHM(r.a) ?? '', inAt: thHM(r.s), outAt: thHM(r.e), minutes, cases: r.c,
      safety: safetyN, fridge: f.n, rackN: k.n, fridgeMiss: f.miss, rackMiss: k.miss,
      bad: !r.s || !r.e || r.c === null || safetyN === 0 || !!f.miss || !!k.miss,
    });
  }
  return { date, trucks: [...byV.values()].sort((a, b) => a.plate.localeCompare(b.plate, 'th')) };
}

const EXE = '#a5520f';
const perCase = (s: ExeStore) => (s.minutes !== null && s.cases ? s.minutes / s.cases : null);
function exeStats(stores: ExeStore[]) {
  const timed = stores.filter((s) => perCase(s) !== null);
  const min = timed.reduce((n, s) => n + s.minutes!, 0), cases = timed.reduce((n, s) => n + s.cases!, 0);
  return { all: stores.length, bad: stores.filter((s) => s.bad).length, avg: cases ? min / cases : null, inStore: stores.reduce((n, s) => n + (s.minutes ?? 0), 0) };
}
const exeHeader = (title: string, sub: string) => (page: string) => box('vertical', [
  txt(`${title}${page}`, { weight: 'bold', size: 'lg', color: '#ffffff' }),
  txt(sub, { size: 'xs', color: '#ffffffcc' }),
], { backgroundColor: EXE, paddingAll: '16px' });
const exeFoot = box('vertical', [txt('ข้อมูลจากหน้าบันทึกเวลาร้านค้า · ไม่นับร้านที่ยกเลิก · นาที/ลัง = เวลาในร้าน ÷ ลัง · พิมพ์ /exe ตามด้วยทะเบียนเพื่อดูทีละร้าน', { size: 'xxs', color: C.faint })], { paddingAll: '12px' });
const statBox = (num: string, label: string, color: string): Flex => box('vertical', [
  txt(num, { size: 'xxl', weight: 'bold', color, align: 'center', wrap: false }),
  txt(label, { size: 'xs', color: C.soft, align: 'center' }),
], { flex: 1 });

function exeMessage(d: ExeDay, when: string): Flex[] {
  const all = d.trucks.flatMap((t) => t.stores);
  const st = exeStats(all);
  const top: Flex[] = [box('horizontal', [
    statBox(String(st.all), 'ร้านที่บันทึก', C.ink), statBox(String(st.all - st.bad), 'ครบทุกข้อ', C.green),
    statBox(String(st.bad), 'ไม่ครบ', C.amber), statBox(st.avg === null ? '–' : st.avg.toFixed(1), 'นาที/ลัง เฉลี่ย', '#1e3a5f'),
  ], { paddingAll: '12px' })];
  const t = (text: string, o: Flex = {}): Flex => ({ type: 'text', text, size: 'xs', align: 'center', ...o });
  const cell = (flex: number, contents: Flex[]): Flex => ({ type: 'box', layout: 'vertical', flex, justifyContent: 'center', contents });
  const row = (contents: Flex[], o: Flex = {}): Flex => ({ type: 'box', layout: 'horizontal', spacing: 'xs', paddingStart: '10px', paddingEnd: '10px', paddingTop: '4px', paddingBottom: '4px', contents, ...o });
  const W = [5, 3, 3, 2, 3];
  const head = row([
    cell(W[0], [t('ร้าน', { weight: 'bold', color: EXE, align: 'start' })]), cell(W[1], [t('ถึงร้าน', { weight: 'bold', color: EXE })]),
    cell(W[2], [t('ในร้าน', { weight: 'bold', color: EXE })]), cell(W[3], [t('ลัง', { weight: 'bold', color: EXE })]),
    cell(W[4], [t('นาที/ลัง', { weight: 'bold', color: EXE })]),
  ], { backgroundColor: '#fdf1e6', paddingTop: '8px', paddingBottom: '8px' });
  const rows: Flex[] = d.trucks.map((tr) => ({
    type: 'box', layout: 'vertical', paddingTop: '8px', paddingBottom: '8px', borderWidth: '1px', borderColor: '#ffffff',
    contents: [
      { type: 'box', layout: 'vertical', paddingStart: '10px', contents: [t(tr.plate, { size: 'sm', weight: 'bold', align: 'start' })] },
      ...tr.stores.map((s) => {
        const pc = perCase(s);
        return row([
          cell(W[0], [t(`ร้านที่ ${s.no}${s.type ? ` · ${s.type}` : ''}`, { size: 'xxs', color: C.soft, align: 'start' })]),
          cell(W[1], [t(s.arrive)]),
          cell(W[2], [s.minutes !== null ? t(hm(s.minutes)) : t(s.inAt ? 'กำลังจับ' : 'ยังไม่เข้า', { color: C.red, weight: 'bold', size: 'xxs' })]),
          cell(W[3], [s.cases !== null ? t(String(s.cases)) : t('ไม่ใส่', { color: C.red, weight: 'bold', size: 'xxs' })]),
          cell(W[4], [t(pc === null ? '–' : pc.toFixed(1), pc === null ? { color: C.grey } : {})]),
        ]);
      }),
      { type: 'separator', margin: 'md', color: C.line },
    ],
  }));
  if (!rows.length) top.push(txt('วันนี้ยังไม่มีร้านค้าที่บันทึก', { color: C.faint, margin: 'lg', align: 'center' }));
  const alt = `Execution ในร้าน ${thDate(d.date)}: ${st.all} ร้าน · ครบ ${st.all - st.bad} · ไม่ครบ ${st.bad}`;
  return pages(alt, exeHeader('สรุป Execution ในร้าน', when ? `${thDate(d.date)} · ข้อมูล ณ ${when} น.` : thDate(d.date)), exeFoot, top, rows, rows.length ? [head] : [], '0px',
    (k) => `และอีก ${k} คัน พิมพ์ /exe ตามด้วยทะเบียนเพื่อดู`);
}

function exeTruckMessage(d: ExeDay, tr: ExeTruck, when: string): Flex[] {
  const st = exeStats(tr.stores);
  const top: Flex[] = [box('horizontal', [
    statBox(String(st.all), 'ร้านที่บันทึก', C.ink), statBox(hm(st.inStore), 'เวลาในร้านรวม', '#1e3a5f'), statBox(String(st.bad), 'ร้านไม่ครบ', st.bad ? C.amber : C.green),
  ], { paddingBottom: '4px' })];
  const icon = (c: Check): Flex => box('vertical', [txt(c === 'ok' ? '✓' : c === 'bad' ? '!' : '–', { size: 'xxs', weight: 'bold', color: '#ffffff', align: 'center', wrap: false })],
    { width: '18px', height: '18px', cornerRadius: '9px', backgroundColor: c === 'ok' ? C.green : c === 'bad' ? C.red : C.grey, justifyContent: 'center', flex: 0 });
  const item = (c: Check, label: string, value: string): Flex => box('horizontal', [
    icon(c), txt(label, { size: 'xs', flex: 5, margin: 'md' }),
    txt(value, { size: 'xs', weight: 'bold', align: 'end', flex: 3, color: c === 'bad' ? C.red : c === 'none' ? C.soft : C.ink }),
  ], { alignItems: 'center', paddingTop: '7px', paddingBottom: '7px', borderWidth: '0px' });
  const n = tr.stores.length;
  const cards: Flex[] = tr.stores.map((s) => {
    const pc = perCase(s);
    const pairRow = (label: string, got: number, miss: string) => item(miss ? 'bad' : got === 2 ? 'ok' : 'none', label, miss || (got === 2 ? 'ครบ' : 'ไม่มีรูป'));
    const lines: Flex[] = [
      s.minutes !== null ? item('ok', `เช็คอิน ${s.inAt} · เช็คเอาท์ ${s.outAt}`, hm(s.minutes))
        : s.inAt ? item('bad', `เช็คอิน ${s.inAt} · ยังไม่เช็คเอาท์`, 'กำลังจับ') : item('bad', 'ยังไม่เช็คอิน', 'ยังไม่เข้า'),
      item(s.cases !== null ? 'ok' : 'bad', 'ยอดลัง', s.cases !== null ? `${s.cases} ลัง` : 'ไม่ใส่'),
      item(pc !== null ? 'ok' : 'none', 'นาทีต่อลัง', pc !== null ? pc.toFixed(1) : 'คำนวณไม่ได้'),
      ...(s.safety !== null ? [item(s.safety ? 'ok' : 'bad', 'วางกรวย หนุนล้อ', s.safety ? `${s.safety} รูป` : 'ไม่มีรูป')] : []),
      pairRow('ตู้เย็น รูปก่อน / หลัง', s.fridge, s.fridgeMiss),
      pairRow('แร็ค รูปก่อน / หลัง', s.rackN, s.rackMiss),
    ];
    const tag = s.no === 1 ? ' · ร้านแรก' : s.no === n ? ' · ร้านสุดท้าย' : '';
    const pill = box('vertical', [txt(s.bad ? 'ไม่ครบ' : 'ครบ', { size: 'xxs', weight: 'bold', color: s.bad ? C.amber : C.green, align: 'center', wrap: false })],
      { backgroundColor: s.bad ? '#fef3c7' : '#dcfce7', cornerRadius: '10px', paddingTop: '3px', paddingBottom: '3px', paddingStart: '10px', paddingEnd: '10px', flex: 0 });
    return box('vertical', [
      box('horizontal', [box('vertical', [
        txt(`ร้านที่ ${s.no}${tag}`, { weight: 'bold', size: 'md' }),
        txt(`ถึงร้าน ${s.arrive} น.${s.type ? ` · ${s.type}` : ''}`, { size: 'xxs', color: C.soft }),
      ], { flex: 1 }), pill], { alignItems: 'center', backgroundColor: '#fdf6ee', paddingAll: '12px' }),
      box('vertical', lines, { paddingStart: '12px', paddingEnd: '12px', paddingBottom: '6px' }),
    ], { borderWidth: '1px', borderColor: '#f3d9bd', cornerRadius: '10px', margin: 'lg' });
  });
  const sub = [thDate(d.date), tr.dman ? `D-Man ${shortName(tr.dman)}` : '', when ? `ข้อมูล ณ ${when} น.` : ''].filter(Boolean).join(' · ');
  return pages(`Execution ${tr.plate} ${thDate(d.date)}: ${st.all} ร้าน · ไม่ครบ ${st.bad}`, exeHeader(`Execution · ${tr.plate}`, sub), exeFoot, top, cards, [], '16px',
    (k) => `และอีก ${k} ร้าน ดูได้ที่หน้าข้อมูลเวลาร้านค้าของแอดมิน`);
}

/* ---------------- talking to LINE ---------------- */

async function send(env: Env, path: 'reply' | 'push', body: Flex) {
  const r = await fetch(`${env.LINE_API_URL || API}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) console.error(`LINE ${path} failed`, r.status, (await r.text()).slice(0, 500));
  return r.ok;
}
const textMsg = (text: string): Flex => ({ type: 'text', text });
const HELP = 'คำสั่งที่ใช้ได้\n/เช็ครถ  สรุปผลตรวจวันนี้\n/เช็คงาน  เวลาทำงานของรถทุกคันวันนี้\n/รถ ทะเบียน  ดูรถคันเดียว เช่น /รถ 82-8087\n/exe  การทำงานในร้านของรถทุกคัน\n/exe ทะเบียน  ดูทีละร้าน เช่น /exe 82-8087\nดูวันอื่นได้ ใส่วันต่อท้าย เช่น /exe ผก 9959 15/12 หรือ /งาน 15/12';

/** optional day at the end of a command: "เมื่อวาน" or day/month (this year); anything else = not a date */
function dayArg(words: string[]): { date: string; rest: string[] } {
  const today = todayTH();
  const last = words[words.length - 1] ?? '';
  const shift = (n: number) => new Date(Date.parse(today) + n * 86400_000).toISOString().slice(0, 10);
  if (last === 'เมื่อวาน') return { date: shift(-1), rest: words.slice(0, -1) };
  if (last === 'วันนี้') return { date: today, rest: words.slice(0, -1) };
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(last);
  if (m) {
    const iso = `${today.slice(0, 4)}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const ok = !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso;
    if (ok) return { date: iso > today ? `${Number(today.slice(0, 4)) - 1}${iso.slice(4)}` : iso, rest: words.slice(0, -1) };
  }
  return { date: today, rest: words };
}

async function answer(env: Env, source: string, text: string): Promise<Flex[] | null> {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t.startsWith('/')) return null;
  if (/^\/(ไอดีกลุ่ม|groupid)$/i.test(t)) return [textMsg(`ไอดีของห้องนี้\n${source}`)];
  if (!allowed(env, source)) return null;
  const [cmd, ...args] = t.split(' ');
  const { date, rest } = dayArg(args);
  const isToday = date === todayTH();
  if (cmd === '/เช็ครถ' && !rest.length) return summaryMessage(await loadDay(env, date), isToday ? nowHM() : '');
  if ((cmd === '/เช็คงาน' || cmd === '/งาน') && !rest.length) return workMessage(env, await loadWork(env, date), isToday ? nowHM() : '');
  // /exe = every vehicle's stores, /exe <ทะเบียน> (or /exe82-8087) = one vehicle
  const exe = /^\/exe/i.test(cmd) ? [cmd.slice(4), ...rest].join(' ').trim() : null;
  if (exe !== null) {
    const day = await loadExe(env, date), when = isToday ? nowHM() : '';
    if (!exe) return exeMessage(day, when);
    const want = keyOf(exe);
    let hits = day.trucks.filter((x) => x.plateKey === want);
    if (!hits.length) hits = day.trucks.filter((x) => x.plateKey.endsWith(want));
    if (hits.length > 1) return [textMsg(`มีหลายคันที่ตรงกับ "${exe}": ${hits.map((x) => x.plate).join(', ')}\nพิมพ์ทะเบียนให้ครบ`)];
    if (hits.length === 1) return exeTruckMessage(day, hits[0], when);
    return [textMsg(`รถทะเบียน ${exe} ยังไม่มีร้านค้าที่บันทึก${isToday ? 'วันนี้' : `วันที่ ${thDate(date)}`}`)];
  }
  // "/รถ82-8087" without a space works too
  const plateText = cmd === '/รถ' ? rest.join(' ') : cmd.startsWith('/รถ') && !cmd.startsWith('/รถ ') ? [cmd.slice(3), ...rest].join(' ') : null;
  if (plateText !== null) {
    const want = keyOf(plateText);
    if (!want) return [textMsg('พิมพ์ทะเบียนต่อท้ายด้วย เช่น /รถ 82-8087')];
    const day = await loadDay(env, date);
    let hits = day.trucks.filter((x) => x.plateKey === want);
    if (!hits.length) hits = day.trucks.filter((x) => x.plateKey.endsWith(want));
    if (hits.length > 1) return [textMsg(`มีหลายคันที่ตรงกับ "${plateText}": ${hits.map((x) => x.plate).join(', ')}\nพิมพ์ทะเบียนให้ครบ`)];
    if (hits.length === 1) return [truckMessage(day, hits[0])];
    const idle = day.notChecked.find((p) => keyOf(p) === want || keyOf(p).endsWith(want));
    const when = isToday ? 'วันนี้' : `วันที่ ${thDate(date)}`;
    return [textMsg(idle ? `${idle} ${when} ยังไม่ได้ตรวจ` : `ไม่พบรถทะเบียน ${plateText} ที่ตรวจ${when}`)];
  }
  return [textMsg(HELP)];
}

interface LineEvent {
  type: string; replyToken?: string;
  source?: { type: string; groupId?: string; roomId?: string; userId?: string };
  message?: { type: string; text?: string };
}

/** POST /api/line/webhook */
export async function lineWebhook(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  if (!lineOn(env)) return new Response('Not found', { status: 404 });
  const raw = await req.text();
  const sig = req.headers.get('x-line-signature') ?? '';
  if (!same(sig, b64(await hmac(env.LINE_CHANNEL_SECRET!, raw)))) return new Response('Bad signature', { status: 401 });
  let events: LineEvent[] = [];
  try { events = (JSON.parse(raw) as { events?: LineEvent[] }).events ?? []; } catch { return new Response('Bad body', { status: 400 }); }
  // answer after LINE has its 200 (LINE waits only a short time)
  exec.waitUntil((async () => {
    for (const ev of events) {
      try {
        const src = ev.source?.groupId ?? ev.source?.roomId ?? ev.source?.userId ?? '';
        if (!ev.replyToken || !src) continue;
        if (ev.type === 'join') {
          await send(env, 'reply', { replyToken: ev.replyToken, messages: [textMsg(allowed(env, src) ? HELP : `ห้องนี้ยังไม่ได้เปิดให้ดูข้อมูล\nส่งไอดีนี้ให้ผู้ดูแลระบบ\n${src}`)] });
          continue;
        }
        if (ev.type !== 'message' || ev.message?.type !== 'text') continue;
        const out = await answer(env, src, ev.message.text ?? '');
        if (out) await send(env, 'reply', { replyToken: ev.replyToken, messages: out });
      } catch (e) {
        console.error('LINE event failed', e);
      }
    }
  })());
  return new Response('OK');
}

/** cron 09:30 Thai time: the day's Pre-Trip summary to every group in LINE_GROUP_IDS */
/** Sunday (Thai date) is a day off: no 09:30 / 20:00 pushes (user, 2026-12-21). Commands still answer on Sundays. */
export const dayOff = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).getUTCDay() === 0;

export async function linePushSummary(env: Env) {
  if (!lineOn(env) || dayOff(todayTH())) return 0;
  const to = (env.LINE_GROUP_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return 0;
  const messages = summaryMessage(await loadDay(env, todayTH()), nowHM());
  let sent = 0;
  for (const id of to) if (await send(env, 'push', { to: id, messages })) sent++;
  return sent;
}

/** cron 20:00 Thai time: the day's work times (as /เช็คงาน) to every group in LINE_GROUP_IDS */
export async function linePushWork(env: Env) {
  if (!lineOn(env) || dayOff(todayTH())) return 0;
  const to = (env.LINE_GROUP_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return 0;
  const messages = workMessage(env, await loadWork(env, todayTH()), nowHM());
  let sent = 0;
  for (const id of to) if (await send(env, 'push', { to: id, messages })) sent++;
  return sent;
}
