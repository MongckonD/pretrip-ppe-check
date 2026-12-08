/**
 * Full-screen photo viewer: tap a thumbnail to open, ← / → (or the side buttons, or a swipe) to move,
 * Esc / ✕ / tap outside to close. "เปิดในแท็บใหม่" opens the original file.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** title: what the photo is, shown big above it (e.g. "วางกรวยและหนุนล้อ"); caption: the details line (plate, store, time, by) */
export interface LightboxPhoto { url: string; caption: string; title?: string }

export function Lightbox({ photos, start, onClose }: { photos: LightboxPhoto[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const n = photos.length;
  const prev = () => setI((x) => (x - 1 + n) % n);
  const next = () => setI((x) => (x + 1) % n);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);

  const p = photos[i];
  if (!p) return null;
  // rendered on <body> so no card / panel around it can clip or shift the full-screen overlay
  return createPortal(
    <div className="lb" role="dialog" aria-modal="true" aria-label={p.caption} onClick={onClose}
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        const dx = e.changedTouches[0].clientX - (touchX.current ?? e.changedTouches[0].clientX);
        if (Math.abs(dx) > 50) { if (dx > 0) prev(); else next(); }
        touchX.current = null;
      }}>
      {/* top bar: what the photo is, then where / when / who; open + close on the right */}
      <div className="lb-top" onClick={(e) => e.stopPropagation()}>
        <div className="lb-label">
          <b>{p.title ?? p.caption}</b>
          {p.title && <span>{p.caption}</span>}
        </div>
        <a className="lb-btn lb-open" href={p.url} target="_blank" rel="noopener noreferrer">เปิดในแท็บใหม่</a>
        <button type="button" className="lb-btn lb-close" onClick={onClose} aria-label="ปิด">✕</button>
      </div>
      <div className="lb-stage">
        <img className="lb-img" src={p.url} alt={p.title ? `${p.title} · ${p.caption}` : p.caption} onClick={(e) => e.stopPropagation()} />
      </div>
      {/* previous / next under the photo, never on top of it */}
      {n > 1 && (
        <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="lb-nav" aria-label="รูปก่อนหน้า" onClick={prev}>‹ ก่อนหน้า</button>
          <span className="lb-bar-count">{i + 1} / {n}</span>
          <button type="button" className="lb-nav" aria-label="รูปถัดไป" onClick={next}>ถัดไป ›</button>
        </div>
      )}
    </div>,
    document.body,
  );
}
