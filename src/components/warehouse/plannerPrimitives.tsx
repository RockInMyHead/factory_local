import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Warehouse2DPlanElement as PlanElement } from '@/store/warehouseStore';
import { clamp } from './plannerGeometry';

export const format = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
export function IconButton({ label, children, active, disabled, onClick }: { label: string; children: ReactNode; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className={`plan-icon-button ${active ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>{children}</button>;
}
export function Field({ label, value, unit, onChange, min = -100000, max = 100000, submitOnly = false, controls = false, step = 1 }: { label: string; value: number; unit?: string; onChange: (n: number) => void; min?: number; max?: number; submitOnly?: boolean; controls?: boolean; step?: number }) {
  const display = (n: number) => String(Number(n.toFixed(2)));
  const [text, setText] = useState(display(value));
  const focused = useRef(false), edited = useRef(false);
  useEffect(() => { if (!focused.current) setText(display(value)); }, [value]);
  const submit = () => {
    const n = Number(text.replace(',', '.'));
    if (text.trim() && Number.isFinite(n)) { const valid = clamp(n, min, max); setText(display(valid)); onChange(valid); }
    else setText(display(value));
    edited.current = false;
  };
  const adjust = (delta: number) => { const n = clamp((Number(text.replace(',', '.')) || value) + delta, min, max); setText(display(n)); onChange(n); };
  return <label className={`plan-field ${controls ? 'with-controls' : ''}`}><span>{label}</span><div>{controls && <button type="button" className="plan-field-step" aria-label={`Уменьшить: ${label}`} onClick={() => adjust(-step)}>−</button>}<input aria-label={label} inputMode="decimal" value={text}
    onFocus={e => { focused.current = true; e.currentTarget.select(); }}
    onChange={e => { edited.current = true; setText(e.target.value); }}
    onBlur={() => { focused.current = false; if (edited.current && !submitOnly) submit(); else if (!edited.current) setText(display(value)); }}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); focused.current = false; e.currentTarget.blur(); }
      if (e.key === 'Escape') { edited.current = false; setText(display(value)); e.currentTarget.blur(); }
    }} />{unit && <span>{unit}</span>}{controls && <button type="button" className="plan-field-step" aria-label={`Увеличить: ${label}`} onClick={() => adjust(step)}>+</button>}</div></label>;
}

export function Dimension({ element: e, unit, active = false }: { element: PlanElement; unit: number; active?: boolean }) {
  const half = e.width / 2, offset = e.depth / 2 + 24 * unit, tick = 4 * unit;
  const flip = Math.cos(e.rotation) < 0 ? 180 : 0;
  return <g transform={`translate(${e.x} ${e.z}) rotate(${e.rotation * 180 / Math.PI})`} pointerEvents="none" fill={active ? '#2563eb' : '#58616d'} stroke={active ? '#2563eb' : '#8a939d'} strokeWidth={0.8 * unit}>
    <path d={`M${-half} ${-e.depth / 2 - 3 * unit} V${-offset - 6 * unit} M${half} ${-e.depth / 2 - 3 * unit} V${-offset - 6 * unit} M${-half} ${-offset} H${half} M${-half - tick} ${-offset + tick} L${-half + tick} ${-offset - tick} M${half - tick} ${-offset + tick} L${half + tick} ${-offset - tick}`} fill="none" />
    <text transform={`translate(0 ${-offset - 6 * unit}) rotate(${flip})`} textAnchor="middle" fontSize={11 * unit} fontWeight="600" stroke="#fafbfc" strokeWidth={4 * unit} paintOrder="stroke">{format(e.width * 100)}</text>
  </g>;
}

export function PlanSymbol({ element: e, selected, unit }: { element: PlanElement; selected?: boolean; unit: number }) {
  const w = e.width, d = e.depth, color = selected ? '#2563eb' : '#425466';
  const architectural = ['window', 'door', 'technicalExit', 'opening', 'column', 'beam', 'stairs', 'balcony', 'floorOpening'].includes(e.kind);
  const labelFontSize = 14 * unit;
  const labelStroke = 4 * unit;
  return <g data-element-id={e.id} data-testid={`plan-${e.kind}`} transform={`translate(${e.x} ${e.z}) rotate(${e.rotation * 180 / Math.PI})`} stroke={color} strokeWidth={1.3 * unit} fill="white">
    <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={e.kind === 'column' ? 'url(#plan-hatch)' : architectural ? '#fff' : '#e2e8f0'} strokeDasharray={['beam', 'floorOpening'].includes(e.kind) ? `${5 * unit} ${3 * unit}` : undefined} />
    {e.kind === 'window' && <><path d={`M${-w / 2} ${-d / 6} H${w / 2} M${-w / 2} ${d / 6} H${w / 2} M0 ${-d / 2} V${d / 2}`} stroke="#4593bb" /><path d={`M${-w / 2 + 0.04} ${-d / 2} V${d / 2} M${w / 2 - 0.04} ${-d / 2} V${d / 2}`} /></>}
    {e.kind === 'opening' && <path d={`M${-w / 2} 0 H${w / 2}`} strokeDasharray={`${4 * unit} ${3 * unit}`} />}
    {e.kind === 'door' && <g transform={`scale(1 ${e.flipped ? -1 : 1})`}><path d={`M${-w / 2} ${-d / 2} v${-w} M${-w / 2} ${-w - d / 2} A${w} ${w} 0 0 1 ${w / 2} ${-d / 2}`} fill="none" /><path d={`M${-w / 2} ${-d / 2} v${-w}`} strokeWidth={3 * unit} /></g>}
    {e.kind === 'technicalExit' && <g><path d={`M${-w / 2} ${-d / 2} V${d / 2} M${w / 2} ${-d / 2} V${d / 2}`} strokeWidth={2.2 * unit} />{Array.from({ length: 6 }, (_, i) => <line key={i} x1={-w / 2 + (i + 0.5) * w / 6} x2={-w / 2 + (i + 0.5) * w / 6} y1={-d / 2} y2={d / 2} stroke="#68849f" />)}<path d={`M${-w / 2} 0 H${w / 2}`} stroke="#2563eb" strokeDasharray={`${5 * unit} ${3 * unit}`} /></g>}
    {e.kind === 'stairs' && <>{Array.from({ length: 10 }, (_, i) => <line key={i} x1={-w / 2} x2={w / 2} y1={-d / 2 + i * d / 10} y2={-d / 2 + i * d / 10} />)}<path d={`M0 ${d * 0.4} V${-d * 0.4} l${-w * 0.15} ${d * 0.1} M0 ${-d * 0.4} l${w * 0.15} ${d * 0.1}`} fill="none" /></>}
    {e.kind === 'balcony' && <path d={`M${-w / 2 + 0.1} ${-d / 2} V${d / 2 - 0.1} H${w / 2 - 0.1} V${-d / 2}`} fill="none" />}
    {e.kind === 'floorOpening' && <path d={`M${-w / 2} ${-d / 2} L${w / 2} ${d / 2} M${w / 2} ${-d / 2} L${-w / 2} ${d / 2}`} strokeDasharray={`${3 * unit} ${3 * unit}`} />}
    <text
      textAnchor="middle"
      dominantBaseline={architectural ? 'auto' : 'central'}
      y={architectural ? -d / 2 - 5 * unit : 0}
      fill={color}
      stroke="#f8fafc"
      strokeWidth={labelStroke}
      paintOrder="stroke"
      fontSize={labelFontSize}
      fontWeight="800"
    >
      {e.label}
    </text>
    <rect x={-w / 2} y={-Math.max(d / 2, 6 * unit)} width={w} height={Math.max(d, 12 * unit)} fill="transparent" stroke="none" />
  </g>;
}
