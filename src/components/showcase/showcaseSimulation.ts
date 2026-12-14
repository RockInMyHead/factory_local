export type Point = [number, number, number];
export type ShowcaseActor = {
  id: string;
  name: string;
  kind: 'forklift' | 'truck';
  color: string;
  route: Point[];
  speed: number;
  offset: number;
  task: string;
  shipment: string;
  cargo: string;
};

export const SHOWCASE_ACTORS: ShowcaseActor[] = [
  { id: 'forklift-1', name: 'ПГ-01', kind: 'forklift', color: '#f5b437', speed: 1.25, offset: 0, task: 'Перемещение палеты к доку №2', shipment: 'OF-2048', cargo: 'Комплектующие · 240 шт.', route: [[-7, 0, 2], [-7, 0, 9], [-9, 0, 9], [-9, 0, 13], [-7, 0, 13], [-7, 0, 9], [-7, 0, 2]] },
  { id: 'forklift-2', name: 'ПГ-02', kind: 'forklift', color: '#f5b437', speed: 1, offset: 9, task: 'Приёмка и размещение палеты', shipment: 'OF-2049', cargo: 'Упаковка · 120 шт.', route: [[-13, 0, 2], [-13, 0, 9], [-17, 0, 9], [-17, 0, 12], [-13, 0, 12], [-13, 0, 9], [-13, 0, 2]] },
  { id: 'truck-1', name: 'ТС-2481', kind: 'truck', color: '#3976d4', speed: 2.2, offset: 22, task: 'Доставка на склад · док №2', shipment: 'OF-2048', cargo: '10 палет · 2 400 шт.', route: [[24, 0, 23], [10, 0, 23], [10, 0, 17], [-9, 0, 17], [-9, 0, 12], [-9, 0, 17], [10, 0, 17], [10, 0, 23], [24, 0, 23]] },
  { id: 'truck-2', name: 'ТС-1093', kind: 'truck', color: '#60b5a4', speed: 2.4, offset: 4, task: 'Отгрузка · выезд с территории', shipment: 'OF-2050', cargo: '8 палет · готовая продукция', route: [[-24, 0, 23], [-24, 0, 17], [-19, 0, 17], [-19, 0, 12], [-19, 0, 17], [-24, 0, 17], [-24, 0, 23], [24, 0, 23], [24, 0, 27], [-24, 0, 27], [-24, 0, 23]] },
];

/** Constant ground speed, independent of frame rate; never writes to the warehouse store. */
export function sampleActor(actor: ShowcaseActor, seconds: number) {
  const lengths = actor.route.slice(1).map((point, index) => Math.hypot(point[0] - actor.route[index][0], point[2] - actor.route[index][2]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let distance = ((Math.max(0, seconds) * actor.speed + actor.offset) % total + total) % total;
  for (let index = 0; index < lengths.length; index++) {
    if (distance <= lengths[index] || index === lengths.length - 1) {
      const from = actor.route[index];
      const to = actor.route[index + 1];
      const progress = lengths[index] ? distance / lengths[index] : 0;
      return { x: from[0] + (to[0] - from[0]) * progress, z: from[2] + (to[2] - from[2]) * progress, heading: Math.atan2(to[0] - from[0], to[2] - from[2]) };
    }
    distance -= lengths[index];
  }
  return { x: actor.route[0][0], z: actor.route[0][2], heading: 0 };
}
