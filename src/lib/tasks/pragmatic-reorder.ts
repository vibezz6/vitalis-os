import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import {
  attachClosestEdge,
  extractClosestEdge,
  type Edge,
} from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { reorderWithEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/util/reorder-with-edge';

export interface ReorderableItem {
  id: string;
}

/**
 * Pure reorder helper for both Pragmatic Drag and Drop edge drops and `⌥↑`/`⌥↓` keyboard moves.
 */
export function reorderTasksByEdge<T extends ReorderableItem>(
  list: readonly T[],
  sourceId: string,
  targetId: string,
  closestEdge: Edge | null,
): T[] {
  const startIndex = list.findIndex((item) => item.id === sourceId);
  const indexOfTarget = list.findIndex((item) => item.id === targetId);
  if (startIndex < 0 || indexOfTarget < 0 || startIndex === indexOfTarget) {
    return [...list];
  }
  return reorderWithEdge({
    list: [...list],
    startIndex,
    indexOfTarget,
    closestEdgeOfTarget: closestEdge,
    axis: 'vertical',
  });
}

export function reorderTasksByKeyboard<T extends ReorderableItem>(
  list: readonly T[],
  id: string,
  direction: 'up' | 'down',
): T[] | null {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= list.length) return null;
  const copy = [...list];
  const [moved] = copy.splice(index, 1);
  copy.splice(targetIndex, 0, moved);
  return copy;
}

/**
 * Binds Pragmatic Drag and Drop (Apache-2.0, vanilla core = zero React 19 peer friction)
 * onto a list item DOM element.
 */
export function bindPragmaticTaskRow(params: {
  element: HTMLElement;
  taskId: string;
  onEdgeChange?: (edge: Edge | null) => void;
}): () => void {
  const { element, taskId, onEdgeChange } = params;
  const cleanDrag = draggable({
    element,
    getInitialData: () => ({ type: 'malex-task', taskId }),
  });
  const cleanDrop = dropTargetForElements({
    element,
    canDrop: ({ source }) => source.data.type === 'malex-task' && source.data.taskId !== taskId,
    getData: ({ input }) =>
      attachClosestEdge(
        { type: 'malex-task', taskId },
        { element, input, allowedEdges: ['top', 'bottom'] },
      ),
    onDragEnter: ({ self }) => onEdgeChange?.(extractClosestEdge(self.data)),
    onDrag: ({ self }) => onEdgeChange?.(extractClosestEdge(self.data)),
    onDragLeave: () => onEdgeChange?.(null),
    onDrop: () => onEdgeChange?.(null),
  });
  return () => {
    cleanDrag();
    cleanDrop();
  };
}

export function monitorPragmaticTaskDrops(
  onReorder: (sourceId: string, targetId: string, edge: Edge | null) => void,
): () => void {
  return monitorForElements({
    canMonitor: ({ source }) => source.data.type === 'malex-task',
    onDrop: ({ source, location }) => {
      const target = location.current.dropTargets[0];
      if (!target) return;
      const sourceId = source.data.taskId;
      const targetId = target.data.taskId;
      if (typeof sourceId !== 'string' || typeof targetId !== 'string') return;
      onReorder(sourceId, targetId, extractClosestEdge(target.data));
    },
  });
}
