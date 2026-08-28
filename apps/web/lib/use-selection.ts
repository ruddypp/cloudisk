'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

/**
 * Selecting one thing, or several.
 *
 * Modelled on how every file manager behaves rather than on what is easy to
 * store: a plain click replaces the selection, a modifier adds to it, and Shift
 * takes everything between the last thing clicked and this one. The anchor for
 * that range is the previous click, not the first item — which is what makes a
 * second Shift-click adjust the range instead of starting a new one.
 *
 * Items are addressed as `kind:id` strings so files and folders can live in one
 * set. The alternative — a set each — needs every caller to remember both, and
 * the first one to forget produces a selection that is half cleared.
 */

export type SelectableKind = 'file' | 'folder';

export interface Selectable {
  kind: SelectableKind;
  id: string;
}

export function keyOf(item: Selectable): string {
  return `${item.kind}:${item.id}`;
}

export interface SelectionModifiers {
  /** Ctrl on Windows and Linux, Command on a Mac. */
  toggle: boolean;
  range: boolean;
}

export function modifiersOf(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): SelectionModifiers {
  return { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey };
}

export function useSelection(items: Selectable[]) {
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);

  // Rebuilt per render from the list as drawn, so a range follows what is on
  // screen rather than the order the API happened to return.
  const order = useMemo(() => items.map(keyOf), [items]);

  const select = useCallback(
    (item: Selectable, modifiers: SelectionModifiers = { toggle: false, range: false }) => {
      const key = keyOf(item);

      setKeys((current) => {
        if (modifiers.range && anchor.current) {
          const from = order.indexOf(anchor.current);
          const to = order.indexOf(key);
          if (from >= 0 && to >= 0) {
            const [start, end] = from < to ? [from, to] : [to, from];
            return new Set(order.slice(start, end + 1));
          }
        }

        if (modifiers.toggle) {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        }

        return new Set([key]);
      });

      // A range keeps its anchor, so the next Shift-click adjusts the same
      // range rather than starting a new one from where it happened to end.
      if (!modifiers.range) anchor.current = key;
    },
    [order],
  );

  const clear = useCallback(() => {
    setKeys(new Set());
    anchor.current = null;
  }, []);

  const selectAll = useCallback(() => setKeys(new Set(order)), [order]);

  const isSelected = useCallback((item: Selectable) => keys.has(keyOf(item)), [keys]);

  const selected = useMemo(
    () =>
      [...keys]
        .map((key) => {
          const [kind, ...rest] = key.split(':');
          return { kind: kind as SelectableKind, id: rest.join(':') };
        })
        // Filtered against what is actually on screen: a file deleted or moved
        // out from under the selection must not stay in it.
        .filter((item) => order.includes(keyOf(item))),
    [keys, order],
  );

  return { selected, count: selected.length, isSelected, select, clear, selectAll };
}
