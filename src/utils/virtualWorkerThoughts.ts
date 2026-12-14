import type { VRole, VWorker } from '@/store/virtualCompanyStore';

const ROLE_THOUGHTS: Record<VRole, string[]> = {
  ceo: [
    'Сверяю приоритеты с задачами на смену…',
    'Проверяю, где узкое место в потоке…',
    'Думаю, кого привлечь к аудиту…',
    'Оцениваю риски по срокам отгрузки…',
  ],
  manager: [
    'Согласую очередь комплектации…',
    'Смотрю загрузку бригад…',
    'Перепроверяю маршруты погрузчиков…',
  ],
  forklift: [
    'Маршрут до ячейки оптимален…',
    'Слежу за высотой вил…',
    'Проверяю проход между рядами…',
  ],
  picker: [
    'Ищу точную ячейку по накладной…',
    'Сверяю SKU со стеллажом…',
    'Думаю, не перепутать ли партию…',
  ],
  packer: [
    'Подбираю короб по габаритам…',
    'Проверяю маркировку…',
    'Контролирую стретч и углы…',
  ],
  loader: [
    'Согласую окно у дока…',
    'Проверяю стяжные ремни…',
    'Учитываю вес палеты…',
  ],
};

const TASK_HINTS: { test: (t: string) => boolean; lines: string[] }[] = [
  {
    test: (t) => /аудит|инвент|пересч|учёт/i.test(t),
    lines: [
      'Сверяю факт с учётными остатками…',
      'Иду по рядам — ищу расхождения…',
      'Запоминаю подозрительные ячейки…',
    ],
  },
  {
    test: (t) => /комплект|сбор|заказ|пикинг/i.test(t),
    lines: [
      'Проверяю список позиций…',
      'Ищу оптимальный путь между рядами…',
      'Сверяю количество с заданием…',
    ],
  },
  {
    test: (t) => /погруз|разгруз|док|фур/i.test(t),
    lines: [
      'Слежу за очередью у рампы…',
      'Проверяю безопасность зоны погрузки…',
    ],
  },
  {
    test: (t) => /упаков|маркир|короб/i.test(t),
    lines: [
      'Подбираю тару под габариты…',
      'Проверяю штрихкод на коробе…',
    ],
  },
  {
    test: (t) => /палет|перемещ|стеллаж/i.test(t),
    lines: [
      'Оцениваю устойчивость штабеля…',
      'Планирую безопасный разворот…',
    ],
  },
];

export function pickThoughtLine(w: VWorker): string {
  const raw = `${w.currentTask?.title ?? ''} ${w.currentTask?.description ?? ''}`;
  for (const block of TASK_HINTS) {
    if (block.test(raw)) {
      const lines = block.lines;
      return lines[hashWorkerId(w.id + String(Date.now() >> 10)) % lines.length];
    }
  }
  const pool = ROLE_THOUGHTS[w.role];
  return pool[hashWorkerId(w.id + String(Math.floor(Date.now() / 3000))) % pool.length];
}

function hashWorkerId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
