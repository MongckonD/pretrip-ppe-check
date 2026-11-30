-- บันทึกเวลาร้านค้า, step 5 (2026-11-30): "ยกเลิกร้าน" with a reason, instead of deleting only the store-front photo.
-- The store stays in the list (shown as ยกเลิก) so the admin sees why it was not delivered; "กดผิด" clears it again.
--   cancel_reason: no_receiver ไม่มีคนรับของ · closed ร้านปิด · refused ร้านไม่รับสินค้า / ยกเลิกออเดอร์ · mistake เพิ่มร้านผิด / ซ้ำ · other อื่นๆ
--   cancel_note:   free text, required for "other" (at most 200 characters)
-- A cancelled store is left out of the in-store averages, cases and photo counts on the admin pages.
-- Travel time to the next store counts from the cancelled store's timer stop, or its arrival when it was never timed.

ALTER TABLE store_photos ADD COLUMN cancelled_at TEXT;
ALTER TABLE store_photos ADD COLUMN cancelled_by TEXT REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE store_photos ADD COLUMN cancel_reason TEXT
  CHECK (cancel_reason IS NULL OR cancel_reason IN ('no_receiver', 'closed', 'refused', 'mistake', 'other'));
ALTER TABLE store_photos ADD COLUMN cancel_note TEXT
  CHECK (cancel_note IS NULL OR length(cancel_note) BETWEEN 1 AND 200);

-- the cancel columns go together; "other" needs a note
CREATE TRIGGER trg_store_photo_cancel BEFORE UPDATE OF cancelled_at, cancel_reason, cancel_note ON store_photos FOR EACH ROW
WHEN (NEW.cancelled_at IS NULL) <> (NEW.cancel_reason IS NULL)
  OR (NEW.cancel_reason = 'other' AND NEW.cancel_note IS NULL)
  OR (NEW.cancelled_at IS NULL AND NEW.cancel_note IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'STORE_CANCEL: cancelled_at and cancel_reason go together; "other" needs cancel_note');
END;
