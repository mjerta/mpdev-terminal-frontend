import { Component, computed, effect, input, output, signal } from '@angular/core';
import { KanbanBoard, KanbanStatus, KanbanTask } from './kanban.model';

interface KanbanColumn {
  readonly status: KanbanStatus;
  readonly tasks: readonly KanbanTask[];
}

interface DragState {
  readonly task: KanbanTask;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly startX: number;
  readonly startY: number;
  active: boolean;
  /** Card's original horizontal slot (the ghost stays pinned to it on touch). */
  cardLeft: number;
  offsetX: number;
  offsetY: number;
  width: number;
}

type FormMode = 'edit-task' | 'add-task' | 'add-project';

interface FormState {
  mode: FormMode;
  taskId?: number;
  statusId?: number;
}

@Component({
  selector: 'app-kanban',
  templateUrl: './kanban.html',
  styleUrl: './kanban.scss',
})
export class KanbanBlock {
  readonly board = input.required<KanbanBoard>();
  readonly taskMoved = output<{ taskId: number; statusId: number }>();
  readonly taskEdited = output<{ taskId: number; patch: { name?: string; description?: string } }>();
  readonly taskAdded = output<{ name: string; description: string; projectId: number; statusId: number }>();
  readonly projectAdded = output<{ title: string; description: string }>();

  /** null = show project menu. */
  protected readonly selectedProjectId = signal<number | null>(null);
  protected readonly expanded = signal(false);
  protected readonly draggingTaskId = signal<number | null>(null);
  protected readonly dropStatusId = signal<number | null>(null);
  protected readonly touchDraggingId = signal<number | null>(null);
  protected readonly touchGhost = signal<{ task: KanbanTask; left: number; top: number; width: number } | null>(null);
  /** Optimistic move while the API round-trip is in flight. */
  protected readonly pendingMove = signal<{ taskId: number; statusId: number } | null>(null);
  protected readonly pendingPercent = signal(0);

  /** The edit/add form, or null when closed. */
  protected readonly form = signal<FormState | null>(null);
  protected readonly formName = signal('');
  protected readonly formDesc = signal('');

  private pendingTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingInterval: ReturnType<typeof setInterval> | undefined;
  private longPressTimer: ReturnType<typeof setTimeout> | undefined;
  private drag: DragState | null = null;

  constructor() {
    // Reconcile: when the reloaded board already reflects the move, clear the
    // optimistic pending state (no flash, no stale "moving" badge).
    effect(() => {
      const pending = this.pendingMove();
      if (!pending) return;
      const task = this.board().tasks.find((t) => t.id === pending.taskId);
      if (task && task.statusId === pending.statusId) this.clearPending();
    });
  }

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
    const pending = this.pendingMove();
    const byId = new Map<number, KanbanTask[]>();
    for (const status of board.statuses) byId.set(status.id, []);
    const unknown: KanbanTask[] = [];
    for (const task of this.visibleTasks()) {
      const statusId = pending && pending.taskId === task.id ? pending.statusId : task.statusId;
      const list = byId.get(statusId);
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

  ngOnDestroy(): void {
    this.clearPending();
    this.clearLongPress();
  }

  /* ------------------------------------------------------------------ *
   * Edit / add form.
   * ------------------------------------------------------------------ */

  protected openAddProject(): void {
    this.form.set({ mode: 'add-project' });
    this.formName.set('');
    this.formDesc.set('');
  }

  protected openAddTask(statusId: number): void {
    this.form.set({ mode: 'add-task', statusId });
    this.formName.set('');
    this.formDesc.set('');
  }

  protected openEditTask(task: KanbanTask): void {
    this.form.set({ mode: 'edit-task', taskId: task.id });
    this.formName.set(task.name);
    this.formDesc.set(task.description ?? '');
  }

  protected closeForm(): void {
    this.form.set(null);
  }

  protected formTitle(): string {
    const f = this.form();
    if (!f) return '';
    if (f.mode === 'add-project') return 'new project';
    if (f.mode === 'add-task') return 'new task';
    return 'edit task';
  }

  protected formFieldLabel(): string {
    return this.form()?.mode === 'add-project' ? 'title' : 'name';
  }

  protected submitForm(): void {
    const f = this.form();
    if (!f) return;
    const name = this.formName().trim();
    const desc = this.formDesc().trim();
    if (!name) return;

    if (f.mode === 'add-project') {
      this.projectAdded.emit({ title: name, description: desc });
    } else if (f.mode === 'add-task') {
      const projectId = this.selectedProjectId();
      if (projectId === null || !f.statusId) return;
      this.taskAdded.emit({ name, description: desc, projectId, statusId: f.statusId });
    } else if (f.mode === 'edit-task' && f.taskId) {
      this.taskEdited.emit({ taskId: f.taskId, patch: { name, description: desc } });
    }
    this.closeForm();
  }

  /* ------------------------------------------------------------------ *
   * Pointer-based drag + long-press to edit. No native HTML5 drag (which
   * would let the browser move a ghost sideways on touch). Direction
   * follows the layout:
   *   - touch/pen (mobile, columns stacked vertically) → vertical only,
   *     ghost pinned to the card's horizontal slot;
   *   - mouse (desktop, columns side by side) → horizontal.
   * Holding still for a moment (instead of moving) opens the edit form.
   * ------------------------------------------------------------------ */

  protected onCardPointerDown(event: PointerEvent, task: KanbanTask): void {
    const el = event.currentTarget as HTMLElement;
    el.setPointerCapture?.(event.pointerId);
    const rect = el.getBoundingClientRect();
    this.drag = {
      task,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      cardLeft: rect.left,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
    };
    this.clearLongPress();
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = undefined;
      if (!this.drag?.active) {
        this.cancelDrag();
        this.openEditTask(task);
      }
    }, 500);
  }

  protected onCardPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const vertical = drag.pointerType !== 'mouse';

    if (!drag.active) {
      if (Math.hypot(dx, dy) < 10) return;
      this.clearLongPress();
      if (vertical) {
        // Mobile: only a vertical move lifts the card; horizontal is not a drag.
        if (Math.abs(dx) >= Math.abs(dy)) {
          this.cancelDrag();
          return;
        }
      } else if (Math.abs(dy) > Math.abs(dx)) {
        this.cancelDrag();
        return;
      }
      drag.active = true;
      this.touchDraggingId.set(drag.task.id);
      this.draggingTaskId.set(drag.task.id);
    }

    event.preventDefault();
    this.touchGhost.set({
      task: drag.task,
      left: vertical ? drag.cardLeft : event.clientX - drag.offsetX,
      top: event.clientY - drag.offsetY,
      width: drag.width,
    });
    this.dropStatusId.set(this.statusAtPoint(event.clientX, event.clientY));
  }

  protected onCardPointerUp(event: PointerEvent): void {
    this.clearLongPress();
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const active = drag.active;
    const task = drag.task;
    this.cancelDrag();
    if (!active) return;
    const statusId = this.statusAtPoint(event.clientX, event.clientY);
    if (statusId === null || statusId <= 0) return;
    this.commitMove(task.id, statusId);
  }

  protected onCardPointerCancel(): void {
    this.clearLongPress();
    this.cancelDrag();
  }

  private cancelDrag(): void {
    this.drag = null;
    this.touchDraggingId.set(null);
    this.touchGhost.set(null);
    this.draggingTaskId.set(null);
    this.dropStatusId.set(null);
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== undefined) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = undefined;
    }
  }

  private statusAtPoint(x: number, y: number): number | null {
    const el = document.elementFromPoint(x, y);
    const col = el?.closest?.('[data-status-id]') as HTMLElement | null;
    if (!col) return null;
    const statusId = Number(col.dataset['statusId']);
    return Number.isFinite(statusId) && statusId > 0 ? statusId : null;
  }

  /** Keep the card in its new slot while the API round-trip runs. */
  private commitMove(taskId: number, statusId: number): void {
    this.setPending(taskId, statusId);
    this.taskMoved.emit({ taskId, statusId });
  }

  protected isPending(task: KanbanTask): boolean {
    return this.pendingMove()?.taskId === task.id;
  }

  private setPending(taskId: number, statusId: number): void {
    this.clearPending();
    this.pendingMove.set({ taskId, statusId });
    this.pendingPercent.set(0);
    this.pendingInterval = setInterval(() => {
      this.pendingPercent.update((p) => (p >= 99 ? 99 : Math.round(p + 1 + (99 - p) * 0.12)));
    }, 110);
    this.pendingTimer = setTimeout(() => this.clearPending(), 5000);
  }

  private clearPending(): void {
    this.pendingMove.set(null);
    this.pendingPercent.set(0);
    if (this.pendingTimer !== undefined) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = undefined;
    }
    if (this.pendingInterval !== undefined) {
      clearInterval(this.pendingInterval);
      this.pendingInterval = undefined;
    }
  }
}
