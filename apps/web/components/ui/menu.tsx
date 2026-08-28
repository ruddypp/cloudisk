'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/lib/cx';

/**
 * The one popover menu in the app: the New button, and the profile button.
 *
 * Not a `<dialog>` — a menu is not modal, and taking focus captive to choose
 * "Upload file" would be wrong. What it does take from the dialog is the parts
 * people expect from every menu they have ever used: Escape closes it, a click
 * outside closes it, the arrow keys walk the items, and the button that opened
 * it gets focus back when it closes so a keyboard user is not dropped at the
 * top of the page.
 *
 * The panel is a portal on `document.body`, placed from the trigger's own
 * rectangle. Positioning it absolutely inside the trigger's parent is simpler
 * and was wrong here: a file tile clips its corners with `overflow-hidden`, and
 * so does the panel the grid sits in, so a tile's menu was sliced off at the
 * tile's edge — "Download" rendered as "ownload". Nothing in the page's flow
 * can clip an element that is not in it.
 */

interface MenuProps {
  /** Rendered as the trigger. Receives the state it needs to describe itself. */
  trigger: (props: {
    open: boolean;
    ref: React.RefObject<HTMLButtonElement | null>;
    onClick: () => void;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    'aria-controls': string;
  }) => React.ReactNode;
  children: React.ReactNode;
  /** Which edge the panel is pinned to. */
  align?: 'start' | 'end';
  className?: string;
}

export function Menu({ trigger, children, align = 'start', className }: MenuProps) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  // Portals need a document, and the server render has none.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /*
    Measured after the panel exists, because where it fits depends on how big
    it is. It is invisible until this runs, so it never appears in the corner
    for a frame before jumping into place.
  */
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    function place() {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const panel = panelRef.current?.getBoundingClientRect();
      if (!trigger || !panel) return;

      const margin = 8;
      const left =
        align === 'end' ? trigger.right - panel.width : trigger.left;
      // Below the trigger, unless the space below cannot hold it and the space
      // above can — the choice every menu makes near the bottom of a window.
      const belowFits = trigger.bottom + margin + panel.height <= window.innerHeight;
      const top = belowFits ? trigger.bottom + margin : trigger.top - margin - panel.height;

      setPosition({
        left: Math.max(margin, Math.min(left, window.innerWidth - panel.width - margin)),
        top: Math.max(margin, top),
      });
    }

    place();

    // The rectangle it was placed against moves when the page does.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, align]);

  const close = useCallback(
    (returnFocus = true) => {
      setOpen(false);
      if (returnFocus) triggerRef.current?.focus();
    },
    [],
  );

  // A click anywhere else dismisses it. Bound on pointerdown rather than click,
  // so the menu is gone before the thing underneath reacts.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  // Opening moves focus into the menu, which is what makes the arrow keys work
  // without the person first having to tab into it.
  useEffect(() => {
    if (!open) return;
    itemsOf(panelRef.current)[0]?.focus();
  }, [open]);

  function onPanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();

    const items = itemsOf(panelRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    // Wraps, so holding one arrow key cannot strand you at an end.
    items[(next + items.length) % items.length]?.focus();
  }

  return (
    <div className={cx('relative', className)}>
      {trigger({
        open,
        ref: triggerRef,
        onClick: () => setOpen((current) => !current),
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': panelId,
      })}

      {open && mounted
        ? createPortal(
            <div
              id={panelId}
              ref={panelRef}
              role="menu"
              onKeyDown={onPanelKeyDown}
              // Choosing an item closes the menu. Caught here rather than wired
              // into every item, so a new item cannot forget to do it.
              onClick={() => close()}
              style={{ top: position?.top ?? 0, left: position?.left ?? 0 }}
              className={cx(
                'fixed z-50 min-w-56 overflow-hidden rounded-panel border border-line bg-surface py-1.5',
                'shadow-[0_16px_40px_-16px_rgb(23_22_15/0.32)]',
                position ? 'tile-in' : 'invisible',
              )}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

interface MenuItemProps {
  icon?: React.ReactNode;
  /** A keyboard hint, shown right-aligned in the way Drive shows one. */
  shortcut?: string;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

export function MenuItem({ icon, shortcut, danger = false, onClick, children }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cx(
        'flex w-full items-center gap-3 px-3.5 py-2 text-left text-[13px] transition-colors',
        danger ? 'text-alert hover:bg-alert-wash' : 'text-ink hover:bg-sunken',
      )}
    >
      {icon ? <span className={danger ? 'text-alert' : 'text-muted'}>{icon}</span> : null}
      <span className="flex-1 truncate">{children}</span>
      {shortcut ? <span className="shrink-0 text-[12px] text-faint">{shortcut}</span> : null}
    </button>
  );
}

/** A titled block at the top of a menu. Not focusable: it is not a choice. */
export function MenuHeader({ children }: { children: React.ReactNode }) {
  return <div className="border-b border-line px-3.5 pb-2.5 pt-1.5">{children}</div>;
}

export function MenuSeparator() {
  return <div role="separator" className="my-1.5 border-t border-line" />;
}

function itemsOf(panel: HTMLElement | null): HTMLElement[] {
  return panel ? Array.from(panel.querySelectorAll<HTMLElement>('[role="menuitem"]')) : [];
}
