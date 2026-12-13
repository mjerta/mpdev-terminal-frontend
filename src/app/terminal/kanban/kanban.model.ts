export interface KanbanProject {
  readonly id: number;
  readonly title: string;
  readonly description: string;
}

export interface KanbanStatus {
  readonly id: number;
  readonly name: string;
  readonly description: string;
}

export interface KanbanTask {
  readonly id: number;
  readonly name: string;
  readonly description: string;
  readonly projectId: number;
  readonly projectTitle: string;
  readonly statusId: number;
  readonly statusName: string;
}

export interface KanbanBoard {
  readonly projects: readonly KanbanProject[];
  readonly statuses: readonly KanbanStatus[];
  readonly tasks: readonly KanbanTask[];
  readonly source: string;
  readonly loadedAt: string;
}

export interface CreateProjectRequest {
  readonly title: string;
  readonly description: string;
}

export interface CreateTaskRequest {
  readonly name: string;
  readonly description?: string;
  readonly projectId: number;
  readonly statusId: number;
}

export type UpdateTaskRequest = CreateTaskRequest;
