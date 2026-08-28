'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx } from '@/lib/cx';

/**
 * The right-click menu.
 *
 * A file manager without one feels like a web page that happens to list files,
 * which is the difference this makes. It is deliberately the same set of
 * actions as the three dots on the row — one list of things you can do, reached
 * two ways — so the two can never drift into offering different verbs.
 *
 * Position is corrected after mount rather than guessed: the menu is measured
 * against the viewport and pulled back inside it, because a right-click near
 * the bottom of a window is exactly where people right-click.
 */

export interface ContextMenuPosition {
  x: number;
  y: number;
}

export function ContextMenu({
  position,
  onClose,
  children,
}: {
  position: ContextMenuPosition;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState(position);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;

    const { width, height } = element.getBoundingClientRect();
    const margin = 8;

    setPlacement({
      x: Math.min(position.x, window.innerWidth - width - margin),
      y: Math.min(position.y, window.innerHeight - height - margin),
    });
  }, [position]);

  useEffect(() => {
    function dismiss() {
      onClose();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }

    // `pointerdown` rather than `click`, so the menu is gone before whatever is
    // underneath it reacts. Scrolling closes it too: a menu anchored to a point
    // in the viewport is wrong the moment the page moves under it.
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);

    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [onClose]);

  return (
    <div
      ref={panel}
      role="menu"
      style={{ left: placement.x, top: placement.y }}
      // Choosing an item closes the menu, caught here rather than wired into
      // every item so a new one cannot forget.
      onClick={onClose}
      onContextMenu={(event) => event.preventDefault()}
      className={cx(
        'fixed z-50 min-w-56 overflow-hidden rounded-panel border border-line bg-surface py-1.5',
        'shadow-[0_16px_40px_-16px_rgb(23_22_15/0.32)] tile-in',
      )}
    >
      {children}
    </div>
  );
}
