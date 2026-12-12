import { InjectionToken } from '@angular/core';
import {
  CreateProjectRequest,
  CreateTaskRequest,
  KanbanBoard,
  KanbanProject,
  KanbanStatus,
  KanbanTask,
  UpdateTaskRequest,
} from './kanban.model';

export interface KanbanSource {
  load(): Promise<KanbanBoard>;
  listProjects(): Promise<KanbanProject[]>;
  listStatuses(): Promise<KanbanStatus[]>;
  listTasks(): Promise<KanbanTask[]>;
  getTask(id: number): Promise<KanbanTask>;
  createProject(request: CreateProjectRequest): Promise<KanbanProject>;
  createTask(request: CreateTaskRequest): Promise<KanbanTask>;
  updateTask(id: number, request: UpdateTaskRequest): Promise<KanbanTask>;
}

export const KANBAN_API_BASE = new InjectionToken<string>('kanban.apiBase', {
  providedIn: 'root',
  factory: () => 'https://gateway.mpdev.nl/project-manager-backend/api/v1',
});

export const KANBAN_TOKEN_STORAGE_KEY = 'mpdev.kanban.jwt';

export class GatewayKanbanSource implements KanbanSource {
  constructor(
    private readonly baseUrl: string,
    private readonly tokenKey: string = KANBAN_TOKEN_STORAGE_KEY,
  ) {}

  async load(): Promise<KanbanBoard> {
    const [projects, statuses, tasks] = await Promise.all([
      this.listProjects(),
      this.listStatuses(),
      this.listTasks(),
    ]);
    return {
      projects,
      statuses,
      tasks,
      source: this.baseUrl,
      loadedAt: new Date().toISOString(),
    };
  }

  async listProjects(): Promise<KanbanProject[]> {
    return this.request<KanbanProject[]>('GET', 'projects');
  }

  async listStatuses(): Promise<KanbanStatus[]> {
    return this.request<KanbanStatus[]>('GET', 'status');
  }

  async listTasks(): Promise<KanbanTask[]> {
    return this.request<KanbanTask[]>('GET', 'tasks');
  }

  async getTask(id: number): Promise<KanbanTask> {
    return this.request<KanbanTask>('GET', `tasks/${id}`);
  }

  async createProject(request: CreateProjectRequest): Promise<KanbanProject> {
    return this.request<KanbanProject>('POST', 'projects', request);
  }

  async createTask(request: CreateTaskRequest): Promise<KanbanTask> {
    return this.request<KanbanTask>('POST', 'tasks', request);
  }

  async updateTask(id: number, request: UpdateTaskRequest): Promise<KanbanTask> {
    return this.request<KanbanTask>('PUT', `tasks/${id}`, request);
  }

  getToken(): string | null {
    try {
      const value = globalThis.localStorage?.getItem(this.tokenKey);
      return value && value.trim() ? value.trim() : null;
    } catch {
      return null;
    }
  }

  setToken(token: string): void {
    globalThis.localStorage?.setItem(this.tokenKey, token.trim());
  }

  clearToken(): void {
    globalThis.localStorage?.removeItem(this.tokenKey);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'network error';
      throw new Error(`${method} ${path}: ${msg}`);
    }

    if (!res.ok) {
      const detail = await this.errorDetail(res);
      throw new Error(`${method} ${path}: HTTP ${res.status}${detail ? ` - ${detail}` : ''}`);
    }

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }

  private async errorDetail(res: Response): Promise<string> {
    const text = await res.text().catch(() => '');
    if (!text) return '';
    try {
      const data = JSON.parse(text) as unknown;
      if (typeof data === 'string') return data;
      if (data && typeof data === 'object') {
        const record = data as Record<string, unknown>;
        for (const key of ['message', 'error', 'detail', 'title']) {
          const value = record[key];
          if (typeof value === 'string' && value) return value;
        }
        // validation maps like { field: "msg" }
        const entries = Object.entries(record)
          .filter(([, v]) => typeof v === 'string' && v)
          .map(([k, v]) => `${k}: ${v}`);
        if (entries.length > 0) return entries.join(', ');
      }
    } catch {
      // fall through to raw text
    }
    return text.slice(0, 160);
  }
}

export const KANBAN_SOURCE = new InjectionToken<KanbanSource>('kanban.source', {
  providedIn: 'root',
  factory: () => new GatewayKanbanSource('https://gateway.mpdev.nl/project-manager-backend/api/v1'),
});
