/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'cloudflare' = ใช้ Worker API จริง, อย่างอื่น = โหมดทดสอบ */
  readonly VITE_BACKEND?: string;
  /** '1' = แสดงฟีเจอร์ร้านค้า/ส่งสินค้า (ยังพัฒนาอยู่) — ดู src/lib/features.ts */
  readonly VITE_FEATURE_STORE_DELIVERY?: string;
  /** '1' = จับเวลาร้านค้า (dev only, never on the live site) */
  readonly VITE_FEATURE_STORE_TIMER?: string;
  /** admin home "ร้านค้าที่ต้องส่ง" block (delivery plan) */
  readonly VITE_FEATURE_ADMIN_PLAN?: string;
  /** staff "ร้านค้าที่ต้องส่ง" sub-tab (store list + store timer) */
  readonly VITE_FEATURE_STAFF_STORES?: string;
  /** store reports: admin home "เวลาส่งสินค้าที่ร้าน" + Data "DATA ร้านค้า" */
  readonly VITE_FEATURE_STORE_REPORTS?: string;
  /** new staff "บันทึกเวลาร้านค้า" page (staging only for now) */
  readonly VITE_FEATURE_STORE_LOG?: string;
  /** "ส่งมอบเงินที่สาขา" time stamp on the work page (staging only for now) */
  readonly VITE_FEATURE_MONEY_HANDOVER?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
/** package.json version, injected by vite.config.ts */
declare const __APP_VERSION__: string;
