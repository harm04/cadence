'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { GripVertical, Plus } from 'lucide-react';
import { cx } from '@/components/ui/cx';

interface DragState {
  ids: string[];
  activeId: string | null;
  overId: string | null;
}

const DragContext = createContext<DragState>({ ids: [], activeId: null, overId: null });

interface SortableBodyProps {
  ids: string[];
  /** New order, the dragged id and the id of the row it was dropped on. */
  onReorder: (ids: string[], movedId: string, overId: string) => void;
  disabled?: boolean;
  children: ReactNode;
}

/**
 * Drag and drop for a table body (spec 3.9): rows stay in place while
 * dragging and a 2px #2F6FEB line shows where the row will land. Keyboard:
 * focus a grip, Space to pick up, arrows to move, Space to drop, Esc to cancel.
 */
export function SortableBody({ ids, onReorder, disabled, children }: SortableBodyProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function end(e: DragEndEvent) {
    setActiveId(null);
    setOverId(null);
    const from = ids.indexOf(String(e.active.id));
    const to = e.over ? ids.indexOf(String(e.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    onReorder(arrayMove(ids, from, to), String(e.active.id), String(e.over!.id));
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragOver={(e: DragOverEvent) => setOverId(e.over ? String(e.over.id) : null)}
      onDragEnd={end}
      onDragCancel={() => {
        setActiveId(null);
        setOverId(null);
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable: 'To pick up a row, press Space. Use the arrow keys to move it, Space to drop it, or Escape to cancel.',
        },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        <DragContext.Provider value={{ ids, activeId, overId }}>
          <tbody>{children}</tbody>
        </DragContext.Provider>
      </SortableContext>
    </DndContext>
  );
}

interface SortableRowProps {
  id: string;
  /** Short name for screen readers, e.g. "PXL-024 Demo Client 24". */
  name: string;
  onInsert?: () => void;
  highlight?: boolean;
  /** Saving: shown at once, dimmed and not editable until the server answers (QA round 2, item 5). */
  pending?: boolean;
  /** No grip and no insert button: the table is not reorderable by hand (Manage > Clients lists newest first). */
  plain?: boolean;
  children: ReactNode;
}

/** One row: 6-dot grip, the Sheets-style "+" at the boundary with the next row, then the cells. */
export function SortableRow({ id, name, onInsert, highlight, pending, plain, children }: SortableRowProps) {
  const { ids, activeId, overId } = useContext(DragContext);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({ id });
  let drop: 'drop-a' | 'drop-b' | null = null;
  if (activeId && overId === id && activeId !== id) drop = ids.indexOf(id) > ids.indexOf(activeId) ? 'drop-a' : 'drop-b';
  return (
    <tr ref={setNodeRef} data-row={id} className={cx(drop, isDragging && 'dragging', highlight && 'own row-flash', pending && 'row-pending')} aria-busy={pending || undefined}>
      {plain ? null : <td className="dh">
        <button
          type="button"
          ref={setActivatorNodeRef}
          className="grip"
          aria-label={`Drag to reorder ${name}`}
          title="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
        {onInsert ? (
          <button type="button" className="rowplus" aria-label="Insert a row below" title="Insert a row below" onClick={onInsert}>
            <Plus aria-hidden="true" />
          </button>
        ) : null}
      </td>}
      {children}
    </tr>
  );
}
