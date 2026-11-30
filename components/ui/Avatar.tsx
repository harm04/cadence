import { cx } from './cx';

export function initials(name: string): string {
  return name
    .split(/[ /,]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export interface AvatarProps {
  name: string;
  color?: string | null;
  size?: 'md' | 'sm';
  className?: string;
}

export function Avatar({ name, color, size = 'md', className }: AvatarProps) {
  return (
    <span className={cx('av', size === 'sm' && 'sm', className)} style={color ? { background: color } : undefined} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
