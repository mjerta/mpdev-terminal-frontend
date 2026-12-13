import { Component, computed, input, output, signal } from '@angular/core';
import { KanbanBoard, KanbanStatus, KanbanTask } from './kanban.model';

interface KanbanColumn {
  readonly status: KanbanStatus;
  readonly tasks: readonly KanbanTask[];
}

interface TouchDragState {
  readonly task: KanbanTask;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  active: boolean;
}

@Component({
  selector: 'app-kanban',
  templateUrl: './kanban.html',
  styleUrl: './kanban.scss',
})
export class KanbanBlock {
  readonly board = input.required<KanbanBoard>();
  readonly taskMoved = output<{ taskId: number; statusId: number }>();

  /** null = show project menu. */
  protected readonly selectedProjectId = signal<number | null>(null);
  protected readonly expanded = signal(false);
  protected readonly draggingTaskId = signal<number | null>(null);
  protected readonly dropStatusId = signal<number | null>(null);
  protected readonly touchDraggingId = signal<number | null>(null);
  protected readonly touchGhost = signal<{
    task: KanbanTask;
    x: number;
    y: number;
    width: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  private touchDrag: TouchDragState | null = null;

  protected readonly projects = computed(() => this.board().projects);

  protected readonly selectedProject = computed(() => {
    const id = this.selectedProjectId();
    if (id === null) return null;
    return this.board().projects.find((p) => p.id === id) ?? null;
  });

  protected readonly visibleTasks = computed(() => {
    const id = this.selectedProjectId();
    if (id === null) return [];
    return this.board().tasks.filter((t) => t.projectId === id);
  });

  protected readonly columns = computed<readonly KanbanColumn[]>(() => {
    const board = this.board();
    const byId = new Map<number, KanbanTask[]>();
    for (const status of board.statuses) byId.set(status.id, []);
    const unknown: KanbanTask[] = [];
    for (const task of this.visibleTasks()) {
      const list = byId.get(task.statusId);
      if (list) list.push(task);
      else unknown.push(task);
    }
    const cols: KanbanColumn[] = board.statuses.map((status) => ({
      status,
      tasks: byId.get(status.id) ?? [],
    }));
    if (unknown.length > 0) {
      cols.push({
        status: { id: -1, name: 'Unassigned', description: 'No matching status' },
        tasks: unknown,
      });
    }
    // De-duplicate statuses by name for display (backend may seed duplicates).
    const seen = new Set<string>();
    return cols.filter((col) => {
      const key = col.status.name.toLowerCase();
      if (seen.has(key) && col.tasks.length === 0) return false;
      seen.add(key);
      return true;
    });
  });

  protected readonly projectCount = computed(() => this.board().projects.length);
  protected readonly taskCount = computed(() => this.visibleTasks().length);

  protected selectProject(id: number | null): void {
    this.selectedProjectId.set(id);
  }

  protected toggleExpanded(): void {
    this.expanded.update((v) => !v);
  }

  /* ------------------------------------------------------------------ *
   * Desktop (mouse) drag: native HTML5 drag-and-drop.
   * ------------------------------------------------------------------ */

  protected onDragStart(event: DragEvent, task: KanbanTask): void {
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(task.id));
    }
    // Let the browser snapshot the drag image before we mark the slot empty.
    setTimeout(() => this.draggingTaskId.set(task.id));
  }

  protected onDragEnd(): void {
    this.draggingTaskId.set(null);
    this.dropStatusId.set(null);
  }

  protected onDragOver(event: DragEvent, statusId: number): void {
    if (this.draggingTaskId() === null) return;
    event.preventDefault();
    this.dropStatusId.set(statusId);
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }

  protected onDragLeave(statusId: number): void {
    if (this.dropStatusId() === statusId) this.dropStatusId.set(null);
  }

  protected onDrop(event: DragEvent, statusId: number): void {
    event.preventDefault();
    const raw = event.dataTransfer?.getData('text/plain');
    const taskId = raw ? Number(raw) : this.draggingTaskId();
    this.draggingTaskId.set(null);
    this.dropStatusId.set(null);
    this.emitMove(taskId, statusId);
  }

  /* ------------------------------------------------------------------ *
   * Touch drag: pointer events + pointer capture. The card stays in the
   * DOM (visibility:hidden keeps its slot open) so capture is reliable.
   * ------------------------------------------------------------------ */

  protected onCardPointerDown(event: PointerEvent, task: KanbanTask): void {
    if (event.pointerType === 'mouse') return;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    this.touchDrag = {
      task,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
  }

  protected onCardPointerMove(event: PointerEvent): void {
    const drag = this.touchDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) < 12) return;
      // Mostly vertical -> let the board scroll, not a drag.
      if (Math.abs(dy) > Math.abs(dx)) {
        this.cancelTouchDrag();
        return;
      }
      drag.active = true;
      this.touchDraggingId.set(drag.task.id);
      this.draggingTaskId.set(drag.task.id);
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.touchGhost.set({
        task: drag.task,
        x: event.clientX,
        y: event.clientY,
        width: rect.width,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      });
    }

    event.preventDefault();
    const ghost = this.touchGhost();
    if (ghost) this.touchGhost.set({ ...ghost, x: event.clientX, y: event.clientY });
    this.dropStatusId.set(this.statusAtPoint(event.clientX, event.clientY));
  }

  protected onCardPointerUp(event: PointerEvent): void {
    const drag = this.touchDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const active = drag.active;
    const task = drag.task;
    this.cancelTouchDrag();
    if (!active) return;
    const statusId = this.statusAtPoint(event.clientX, event.clientY);
    this.emitMove(task.id, statusId);
  }

  protected onCardPointerCancel(): void {
    this.cancelTouchDrag();
  }

  private cancelTouchDrag(): void {
    this.touchDrag = null;
    this.touchDraggingId.set(null);
    this.touchGhost.set(null);
    this.draggingTaskId.set(null);
    this.dropStatusId.set(null);
  }

  private statusAtPoint(x: number, y: number): number | null {
    const el = document.elementFromPoint(x, y);
    const col = el?.closest?.('[data-status-id]') as HTMLElement | null;
    if (!col) return null;
    const statusId = Number(col.dataset['statusId']);
    return Number.isFinite(statusId) && statusId > 0 ? statusId : null;
  }

  private emitMove(taskId: number | null, statusId: number | null): void {
    if (!taskId || !Number.isSafeInteger(taskId) || taskId <= 0) return;
    if (!statusId || statusId <= 0) return;
    const task = this.board().tasks.find((t) => t.id === taskId);
    if (!task || task.statusId === statusId) return;
    this.taskMoved.emit({ taskId, statusId });
  }
}
