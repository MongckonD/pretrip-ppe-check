/**
 * โหมดพนักงาน (switch staffMode): an admin account linked to an employee can also work on the staff page.
 *   - cookie pt_mode=staff: the Worker serves the staff page (/) to that admin instead of sending it to /admin/
 *   - every API call from the staff page carries x-pretrip-mode: staff, so the Worker runs it as a staff account
 *     (staff rules only); calls from /admin/ stay admin. See worker/index.ts (staffModeOk).
 */
import { FEATURES } from './features';

const COOKIE = 'pt_mode';
/** this tab shows the staff page (not /admin/) */
export const onStaffPage = () => typeof window !== 'undefined' && !window.location.pathname.toLowerCase().startsWith('/admin');
export const staffCookie = () => typeof document !== 'undefined' && /(?:^|;\s*)pt_mode=staff(?:;|$)/.test(document.cookie);
export function setStaffCookie(on: boolean) {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = on ? `${COOKIE}=staff; path=/; samesite=strict${secure}` : `${COOKIE}=; path=/; max-age=0; samesite=strict${secure}`;
}
/** an admin who may switch to the staff page */
export const canSwitchToStaff = (me: { role: string; employee_id: string | null } | null | undefined) =>
  FEATURES.staffMode && !!me && me.role === 'admin' && !!me.employee_id;
/** "หน้าพนักงาน" (from /admin/) */
export function goStaffPage() { setStaffCookie(true); window.location.assign('/'); }
/** "หน้าแอดมิน" (from the staff page) */
export function goAdminPage() { setStaffCookie(false); window.location.assign('/admin/'); }
