/**
 * Feature switches: features still in development stay in the code but are hidden until switched on.
 *
 *   VITE_FEATURE_STORE_DELIVERY=1 → store delivery: staff "บันทึกเวลาส่งสินค้า" sub-tab (store-visit timer)
 *                                   and the admin home "ร้านค้าที่ต้องส่ง" block (delivery plan)
 *
 * Off on the live site (version 1, .env.production). On for local development:
 *   npm run dev:store  → test mode with the feature on   (.env.store)
 *   npm run dev:cf     → local Worker + local D1, feature on (.env.cloudflare)
 * To release: set the switch to 1 in .env.production, build and deploy.
 */
const on = (v: string | undefined) => v === '1' || v === 'true';

export const FEATURES = {
  storeDelivery: on(import.meta.env.VITE_FEATURE_STORE_DELIVERY),
  /** store-delivery timer (จับเวลาร้านค้า, table store_visits): on since version 1.2.0 (needs the Worker var FEATURE_STORE_TIMER too) */
  storeTimer: on(import.meta.env.VITE_FEATURE_STORE_TIMER),
  /**
   * admin home "ร้านค้าที่ต้องส่ง" block (import / add / clear the delivery plan).
   * Switched off on the live site 2026-11-26 at the supervisor's request — the code and the data stay; set to 1 to bring it back.
   */
  adminPlan: on(import.meta.env.VITE_FEATURE_ADMIN_PLAN),
  /**
   * staff Time activities → "ร้านค้าที่ต้องส่ง" sub-tab (store list + store timer, linked to the work timer).
   * Switched off 2026-11-26 at the supervisor's request while the workflow is redesigned — code and data kept; 1 = show again.
   */
  staffStores: on(import.meta.env.VITE_FEATURE_STAFF_STORES),
  /**
   * store reports: admin home "เวลาส่งสินค้าที่ร้าน" and the Data page "DATA ร้านค้า" tab.
   * Switched off 2026-11-26 together with adminPlan / staffStores — code and data kept; 1 = show again.
   */
  storeReports: on(import.meta.env.VITE_FEATURE_STORE_REPORTS),
  /**
   * staff Time activities → "บันทึกเวลาร้านค้า": the new store-time page (from scratch, contents to be defined).
   * On since 2026-11-29 (live, staging and local development).
   */
  storeLog: on(import.meta.env.VITE_FEATURE_STORE_LOG),
  /**
   * work page "ส่งมอบเงินที่สาขา": a time stamp (server time) under the work clock.
   * On since 2026-11-29 (live, staging and local development).
   */
  moneyHandover: on(import.meta.env.VITE_FEATURE_MONEY_HANDOVER),
  /**
   * PPE "ถ่ายรูปเพื่อยืนยันว่ามีการตรวจ PPE" (team photo required before saving) + admin column "รูปทีม".
   * Staging only for now (live off since 2026-12-01); needs the Worker var FEATURE_PPE_PHOTO too.
   */
  ppePhoto: on(import.meta.env.VITE_FEATURE_PPE_PHOTO),
  /**
   * work page "ถึงสาขา" stamp above the money handover + its column in the admin store log / DATA.
   * Staging only for now (live off since 2026-12-01); needs moneyHandover and the Worker var FEATURE_BRANCH_ARRIVAL too.
   */
  branchArrival: on(import.meta.env.VITE_FEATURE_BRANCH_ARRIVAL),
} as const;

/**
 * app version shown in the menu and on the login page (from package.json), short form: 1.0.0 → "1.0", 1.0.1 → "1.0.1".
 * 2026-11-25: set back to 1.0 before real use starts (the code is not rolled back, only the number) — count up once in use.
 */
export const APP_VERSION: string = __APP_VERSION__.replace(/\.0$/, '');
