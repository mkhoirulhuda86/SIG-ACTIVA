import type { ComponentPropsWithoutRef } from 'react';
import styles from './dashboard.module.css';

type MonthTargetProps = Omit<ComponentPropsWithoutRef<'rect'>, 'x' | 'y' | 'width' | 'height'> & {
  center: number;
  top: number;
  hitWidth: number;
  hitHeight: number;
  labelBaseline: number;
};

/** Keep the large SVG hit area, but show keyboard focus around the month label. */
export default function ChartMonthTarget({
  center, top, hitWidth, hitHeight, labelBaseline, onKeyDown, onBlur, ...handlers
}: MonthTargetProps) {
  return (
    <g>
      <rect
        {...handlers}
        x={center - hitWidth / 2}
        y={top}
        width={hitWidth}
        height={hitHeight}
        fill="transparent"
        role="button"
        tabIndex={0}
        className={styles.monthHitTarget}
        onPointerDown={event => {
          // Some mobile SVG implementations report :focus-visible after a tap.
          // Preserve native focus and click semantics without drawing a keyboard mark.
          event.currentTarget.setAttribute('data-pointer-focus', '');
        }}
        onBlur={event => {
          event.currentTarget.removeAttribute('data-pointer-focus');
          onBlur?.(event);
        }}
        onKeyDown={event => {
          if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
            event.currentTarget.removeAttribute('data-pointer-focus');
          }
          onKeyDown?.(event);
        }}
      />
      <rect
        x={center - 18}
        y={labelBaseline - 12}
        width={36}
        height={17}
        rx={4}
        vectorEffect="non-scaling-stroke"
        className={styles.monthFocusMark}
        aria-hidden="true"
      />
    </g>
  );
}
