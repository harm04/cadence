import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';

export interface TooltipProps {
  content: ReactNode;
  /** A single focusable element (link, button, input). */
  children: ReactElement<{ 'aria-describedby'?: string }>;
}

/**
 * Tooltip for any focusable element (IconButton has its own built in).
 * Shows on hover and keyboard focus, same dark style as icon button tooltips.
 */
export function Tooltip({ content, children }: TooltipProps) {
  const id = useId();
  return (
    <span className="tip">
      {cloneElement(children, { 'aria-describedby': id })}
      <span role="tooltip" id={id}>
        {content}
      </span>
    </span>
  );
}
