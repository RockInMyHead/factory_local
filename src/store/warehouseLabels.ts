import { create } from 'zustand';

type Label = { id: string; labelId?: string; locationLabelId?: string };
type Labels = { shelves: Label[]; pallets: Label[] };
export const useConfirmedLabels = create<Labels>(() => ({ shelves: [], pallets: [] }));

export function confirmLabels({ shelves, pallets }: Labels) {
  const pick = ({id, labelId, locationLabelId}: Label) => ({id, labelId, locationLabelId});
  useConfirmedLabels.setState({ shelves: shelves?.map(pick) ?? [], pallets: pallets?.map(pick) ?? [] });
}

export function equipmentCode(labels: Labels, company: number | null | undefined, type: 'shelf' | 'pallet', id: string) {
  const label = (type === 'shelf' ? labels.shelves : labels.pallets).find(row => row.id === id)?.labelId;
  return label && company ? `warehouse-label:${company}:${type}:${label}` : '';
}

export function locationCode(labels: Labels, company: number | null | undefined, id: string) {
  const match = /^shelf-level:(.+):(\d+)$/.exec(id) || /^shelf-slot:(.+):(\d+):(\d+)$/.exec(id);
  if (!match || !company) return '';
  const label = labels.shelves.find(s => s.id === match[1])?.locationLabelId;
  return label ? ['warehouse-location',company,label,...match.slice(2)].join(':') : '';
}

export function resolveLabel(labels: Labels, company: number | null | undefined, code: string) {
  const [kind, owner, key, value, slot] = code.split(':');
  if (!['warehouse-label','warehouse-location'].includes(kind)) return code;
  if (!company || owner !== String(company)) return null;
  if (kind === 'warehouse-label') {
    if (!/^warehouse-label:\d+:(shelf|pallet):[a-f0-9-]+$/.test(code)) return null;
    return (key === 'shelf' ? labels.shelves : labels.pallets).find(row => row.labelId === value)?.id ?? null;
  }
  if (!/^warehouse-location:\d+:[a-f0-9-]+:\d+(:\d+)?$/.test(code)) return null;
  const shelf = labels.shelves.find(s => s.locationLabelId === key);
  if (!shelf) return null;
  return slot === undefined ? `shelf-level:${shelf.id}:${value}` : `shelf-slot:${shelf.id}:${value}:${slot}`;
}
