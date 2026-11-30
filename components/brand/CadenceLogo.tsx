import { CADENCE_MARK_RECTS } from '@/lib/brand/mark';
import { cx } from '@/components/ui/cx';

interface CadenceLogoProps {
  /** Drawn size in px. 16 for a favicon, 28 to 40 for the lockup. */
  size?: number;
  className?: string;
  title?: string;
}

/** Geometric Cadence mark. Inherits color so it works on light and dark surfaces. */
export function CadenceLogo({ size = 28, className, title = 'Cadence' }: CadenceLogoProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={cx('cadence-mark', className)} role="img" aria-label={title}>
      {CADENCE_MARK_RECTS.map((r) => (
        <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.width} height={r.height} rx={0.7} fill="currentColor" />
      ))}
    </svg>
  );
}

/** Mark plus the CADENCE / BY PIXELIZT wordmark used in the shell and on sign-in. */
export function CadenceLockup({ size = 28, centered = false }: { size?: number; centered?: boolean }) {
  return (
    <div className={cx('brand', centered && 'brand-center')}>
      <CadenceLogo size={size} />
      <div className="brand-copy">
        <div className="brand-name">CADENCE</div>
        <div className="brand-tag">BY PIXELIZT</div>
      </div>
    </div>
  );
}
