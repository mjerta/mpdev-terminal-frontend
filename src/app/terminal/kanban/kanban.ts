import { Component, computed, input } from '@angular/core';
import { KanbanBoard, KanbanStatus, KanbanTask } from './kanban.model';

interface KanbanColumn {
  readonly status: KanbanStatus;
  readonly tasks: readonly KanbanTask[];
}

@Component({
  selector: 'app-kanban',
  templateUrl: './kanban.html',
  styleUrl: './kanban.scss',
})
export class KanbanBlock {
  readonly board = input.required<KanbanBoard>();

  protected readonly columns = computed<readonly KanbanColumn[]>(() => {
    const board = this.board();
    const byId = new Map<number, KanbanTask[]>();
    for (const status of board.statuses) byId.set(status.id, []);
    const unknown: KanbanTask[] = [];
    for (const task of board.tasks) {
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
  protected readonly taskCount = computed(() => this.board().tasks.length);
}
