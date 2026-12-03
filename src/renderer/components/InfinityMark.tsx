import { useId } from 'react';

interface InfinityMarkProps {
  /** width in px; height is half of it */
  size?: number;
  className?: string;
  title?: string;
}

/** Path of a symmetric lemniscate in a 64x32 box. */
const PATH =
  'M32 16C26 6 18 4 12 4 6 4 2 9 2 16s4 12 10 12c6 0 14-2 20-12s14-12 20-12c6 0 10 5 10 12s-4 12-10 12c-6 0-14-2-20-12z';

/**
 * Animated "∞": a neon gradient loop with a bright pulse that keeps running
 * around it. Pure SVG + CSS (see .inf-mark in pages.css), respects reduced motion.
 */
export function InfinityMark({ size = 44, className, title }: InfinityMarkProps) {
  const gid = `inf-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <span
      className={`inf-mark${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={title ?? '∞'}
      title={title}
      style={{ width: size, height: size / 2 }}
    >
      <svg viewBox="-3 -3 70 38" width={size} height={size / 2} aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#00d5ff" />
            <stop offset="0.5" stopColor="#3ddc97" />
            <stop offset="1" stopColor="#00acff" />
          </linearGradient>
        </defs>
        <path className="inf-mark__base" d={PATH} stroke={`url(#${gid})`} />
        <path className="inf-mark__flow" d={PATH} pathLength={128} />
      </svg>
    </span>
  );
}
