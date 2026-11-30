import { forwardRef, type HTMLAttributes, type InputHTMLAttributes, type TdHTMLAttributes, type ThHTMLAttributes } from 'react';
import { cx } from './cx';

/** Table primitives (spec 2.4): #F6F7F9 sticky header, hairline borders, ~40px rows, even rows #FCFCFD. */

export function TableWrap({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('tbl-wrap', className)} {...rest} />;
}

export function Table({ className, plain, ...rest }: HTMLAttributes<HTMLTableElement> & { plain?: boolean }) {
  return <table className={cx('tbl', plain && 'plain', className)} {...rest} />;
}

export function THead(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead {...props} />;
}

export function TBody(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody {...props} />;
}

export function Tr(props: HTMLAttributes<HTMLTableRowElement>) {
  return <tr {...props} />;
}

export function Th({ scope = 'col', ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th scope={scope} {...rest} />;
}

export function Td({ bold, muted, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { bold?: boolean; muted?: boolean }) {
  return <td className={cx(bold && 'b', muted && 'muted', className)} {...rest} />;
}

/** Inline edit cell: reads as plain text until hover or focus, then shows a 1px #C9CDD6 border. */
export const CellInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function CellInput(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx('cellin', className)} {...rest} />;
});
