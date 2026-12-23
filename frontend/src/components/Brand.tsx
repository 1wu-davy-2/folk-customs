import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { cx, initials } from '../utils';

export function BrandMark({ size = 38 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="瓜田标志"
      className="brand-mark"
    >
      <rect width="64" height="64" rx="17" fill="#173F34" />
      <path d="M9 40a23 23 0 0 1 46 0Z" fill="#2E7D5E" />
      <path d="M13.5 40a18.5 18.5 0 0 1 37 0Z" fill="#FBF6E9" />
      <path d="M18 40a14 14 0 0 1 28 0Z" fill="#E4573C" />
      <ellipse cx="28" cy="34" rx="1.8" ry="2.7" fill="#2B2118" transform="rotate(-24 28 34)" />
      <ellipse cx="36" cy="34" rx="1.8" ry="2.7" fill="#2B2118" transform="rotate(24 36 34)" />
      <ellipse cx="32" cy="38" rx="1.6" ry="2.4" fill="#2B2118" />
    </svg>
  );
}

export function Brand({
  light = false,
  compact = false,
}: {
  light?: boolean;
  compact?: boolean;
}) {
  return (
    <Link to="/" className={cx('brand', light && 'brand-light', compact && 'brand-compact')}>
      <BrandMark size={compact ? 34 : 40} />
      <span className="brand-text">
        <strong>瓜田</strong>
        {!compact && <small>GUA TIAN</small>}
      </span>
    </Link>
  );
}

export function Avatar({
  name,
  color,
  size = 40,
  className,
}: {
  name: string;
  color: string;
  size?: number;
  className?: string;
}) {
  const style: CSSProperties = {
    width: size,
    height: size,
    backgroundColor: color || '#1F6D52',
    fontSize: Math.max(12, Math.round(size * 0.4)),
  };
  return (
    <span className={cx('avatar', className)} style={style} aria-hidden="true">
      {initials(name)}
    </span>
  );
}