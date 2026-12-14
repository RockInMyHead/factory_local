import { create } from 'zustand';
import { useWarehouseStore } from '@/store/warehouseStore';
import { buildPatrolWaypoints, initialPatrolLeg } from '@/utils/virtualWorkerPatrol';
import { pickThoughtLine } from '@/utils/virtualWorkerThoughts';

export type VRole = 'ceo' | 'manager' | 'forklift' | 'picker' | 'packer' | 'loader';

export interface VWorker {
  id: string;
  name: string;
  role: VRole;
  avatar: string;
  status: 'idle' | 'working' | 'moving';
  currentTask: VTask | null;
  position: [number, number];
  targetPosition: [number, number] | null;
  speed: number;
  color: string;
  patrolLeg?: number;
  thoughtLine?: string;
  thoughtExpiresAt?: number;
  external?: boolean;
  paperclipLiveThought?: boolean;
}

export interface VTask {
  id: string;
  title: string;
  description: string;
  assigneeId: string;
  status: 'pending' | 'in_progress' | 'done';
  targetShelfId?: string;
  createdAt: number;
}

export const ROLE_LABELS: Record<VRole, string> = {
  ceo: 'Генеральный директор',
  manager: 'Менеджер',
  forklift: 'Водитель погрузчика',
  picker: 'Комплектовщик',
  packer: 'Упаковщик',
  loader: 'Грузчик',
};

export const ROLE_COLORS: Record<VRole, string> = {
  ceo: '#DC9F85',
  manager: '#eab308',
  forklift: '#f97316',
  picker: '#3b82f6',
  packer: '#22c55e',
  loader: '#a855f7',
};

const WORKER_NAMES: { name: string; role: VRole }[] = [
  { name: 'Алексей Иванов', role: 'ceo' },
  { name: 'Мария Соколова', role: 'manager' },
  { name: 'Дмитрий Козлов', role: 'forklift' },
  { name: 'Елена Петрова', role: 'picker' },
  { name: 'Сергей Новиков', role: 'picker' },
  { name: 'Анна Морозова', role: 'packer' },
  { name: 'Иван Волков', role: 'loader' },
  { name: 'Ольга Лебедева', role: 'loader' },
];

const TASK_TEMPLATES: Omit<VTask, 'id' | 'assigneeId' | 'status' | 'createdAt'>[] = [
  { title: 'Разгрузка фуры', description: 'Принять 24 палеты со входа' },
  { title: 'Инвентаризация ряд 3', description: 'Пересчёт товаров на стеллажах ряда 3' },
  { title: 'Перемещение палет', description: 'Переместить 4 палеты с зоны хранения на отгрузку' },
  { title: 'Комплектация заказа #417', description: 'Собрать 12 позиций для отправки' },
  { title: 'Упаковка партии', description: 'Стретч-плёнка, маркировка, 8 коробок' },
  { title: 'Размещение на стеллаж', description: 'Разместить новый товар на свободные ячейки' },
  { title: 'Контроль зоны погрузки', description: 'Проверить свободные доки и очередь машин' },
  { title: 'Контроль склада', description: 'Визуальный контроль порядка и безопасности' },
];

let _nextId = 1;
function genId() {
  return `vw-${_nextId++}`;
}
function genTaskId() {
  return `vt-${_nextId++}`;
}

function randomPos(): [number, number] {
  return [Math.random() * 30 - 15, Math.random() * 30 - 15];
}

function createInitialWorkers(): VWorker[] {
  return WORKER_NAMES.map((w) => {
    const id = genId();
    const worker: VWorker = {
      id,
      name: w.name,
      role: w.role,
      avatar: w.name
        .split(' ')
        .map((n) => n[0])
        .join(''),
      status: 'idle' as const,
      currentTask: null,
      position: randomPos(),
      targetPosition: null,
      speed: 1.2 + Math.random() * 0.8,
      color: ROLE_COLORS[w.role],
      patrolLeg: 0,
      thoughtExpiresAt: 0,
    };
    worker.thoughtLine = pickThoughtLine(worker);
    worker.thoughtExpiresAt = Date.now() + 2500;
    return worker;
  });
}

interface VCompanyState {
  workers: VWorker[];
  tasks: VTask[];
  selectedWorkerId: string | null;
  simulationRunning: boolean;
  dataSource?: 'local' | 'paperclip';
  paperclipConnected?: boolean;
  selectWorker: (id: string | null) => void;
  startSimulation: () => void;
  stopSimulation: () => void;
  tick: (dt: number) => void;
  seedDemoWorkers: () => void;
}

export const useVirtualCompanyStore = create<VCompanyState>((set, get) => ({
  workers: [],
  tasks: [],
  selectedWorkerId: null,
  simulationRunning: false,
  dataSource: 'local',
  paperclipConnected: false,

  selectWorker: (id) => set({ selectedWorkerId: id }),

  startSimulation: () => set({ simulationRunning: true }),

  stopSimulation: () => set({ simulationRunning: false }),

  seedDemoWorkers: () =>
    set({
      workers: createInitialWorkers(),
      tasks: [],
      selectedWorkerId: null,
      simulationRunning: false,
    }),

  tick: (dt) => {
    const { workers, simulationRunning } = get();
    if (!simulationRunning) return;

    const { shelves, floorZones } = useWarehouseStore.getState();
    const waypoints = buildPatrolWaypoints(shelves, floorZones);
    const nWp = waypoints.length;

    const updatedWorkers = workers.map((w) => {
      const updated = { ...w };
      const now = Date.now();

      if (!updated.thoughtExpiresAt || now > updated.thoughtExpiresAt) {
        updated.thoughtLine = pickThoughtLine(updated);
        updated.thoughtExpiresAt = now + 2600 + Math.random() * 1400;
      }

      let leg = updated.patrolLeg ?? initialPatrolLeg(updated.id, nWp);
      const wpAt = (): [number, number] => waypoints[leg % nWp];

      if (!updated.currentTask && Math.random() < 0.008) {
        const tmpl = TASK_TEMPLATES[Math.floor(Math.random() * TASK_TEMPLATES.length)];
        const task: VTask = {
          ...tmpl,
          id: genTaskId(),
          assigneeId: w.id,
          status: 'in_progress',
          createdAt: Date.now(),
        };
        updated.currentTask = task;
        updated.status = 'moving';
        updated.targetPosition = wpAt();
        updated.patrolLeg = leg;
      } else if (!updated.targetPosition && Math.random() < 0.006) {
        updated.targetPosition = wpAt();
        updated.patrolLeg = leg;
        updated.status = 'moving';
      }

      if (updated.targetPosition) {
        const dx = updated.targetPosition[0] - updated.position[0];
        const dz = updated.targetPosition[1] - updated.position[1];
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < 0.15) {
          updated.position = [...updated.targetPosition];
          updated.targetPosition = null;
          leg = (leg + 1) % nWp;
          updated.patrolLeg = leg;
          if (updated.currentTask) {
            if (updated.status === 'moving') {
              updated.status = 'working';
            } else if (Math.random() < 0.02) {
              updated.currentTask = { ...updated.currentTask, status: 'done' };
              updated.status = 'idle';
              updated.currentTask = null;
            }
          } else {
            updated.status = 'idle';
          }
        } else {
          const step = updated.speed * dt;
          updated.position = [
            updated.position[0] + (dx / dist) * Math.min(step, dist),
            updated.position[1] + (dz / dist) * Math.min(step, dist),
          ];
        }
      } else if (!updated.currentTask) {
        if (updated.status === 'working' && Math.random() < 0.012) {
          updated.targetPosition = wpAt();
          updated.patrolLeg = leg;
          updated.status = 'moving';
        } else if (updated.status === 'working' && Math.random() < 0.004) {
          updated.currentTask = null;
          updated.status = 'idle';
        } else if (updated.status === 'idle' && Math.random() < 0.006) {
          updated.targetPosition = wpAt();
          updated.patrolLeg = leg;
          updated.status = 'moving';
        }
      }

      return updated;
    });

    set({ workers: updatedWorkers });
  },
}));
