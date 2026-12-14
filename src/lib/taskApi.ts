export type WarehouseTaskStatus = 'open' | 'done' | 'problem';
export type WarehouseTaskType = 'manual' | 'move';

export type WarehouseTask = {
  id: number;
  title: string;
  description: string;
  type: WarehouseTaskType;
  status: WarehouseTaskStatus;
  assigneeId: number;
  assigneeLogin: string;
  assigneeName?: string;
  createdByUserId: number | null;
  createdByLogin: string;
  createdByName?: string;
  dueAt: string;
  payload: Record<string, unknown>;
  problemText: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Ошибка задач');
  }
  return data as T;
}

export async function fetchTasks(token: string, assignedOnly = false) {
  const response = await fetch(`/api/tasks${assignedOnly ? '?assignedOnly=1' : ''}`, {
    headers: authHeaders(token),
  });
  return readJson<{ tasks: WarehouseTask[] }>(response);
}

export async function createTask(
  token: string,
  payload: {
    title: string;
    description: string;
    assigneeId: number;
    dueAt?: string;
    type?: WarehouseTaskType;
    sourceQrId?: string;
    targetQrId?: string;
    targetLabel?: string;
  },
) {
  const response = await fetch('/api/tasks', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
  return readJson<{ task: WarehouseTask }>(response);
}

export async function completeTask(token: string, taskId: number, confirmation?: { sourceScan?: string; destinationScan?: string }) {
  const response = await fetch(`/api/tasks/${taskId}/complete`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(confirmation || {}),
  });
  return readJson<{ task: WarehouseTask }>(response);
}

export async function markTaskProblem(token: string, taskId: number, problemText = '') {
  const response = await fetch(`/api/tasks/${taskId}/problem`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ problemText }),
  });
  return readJson<{ task: WarehouseTask }>(response);
}

export async function createAutoMoveTask(
  token: string,
  payload: {
    objectType: string;
    objectId: string;
    objectName: string;
    sourceQrId?: string;
    target: {
      x?: number;
      z?: number;
      palletId?: string;
      shelfId?: string;
      shelfLevel?: number;
      shelfSlot?: number;
      label?: string;
      qrId?: string;
    };
  },
) {
  const response = await fetch('/api/tasks/auto/move', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
  return readJson<{ task: WarehouseTask }>(response);
}
