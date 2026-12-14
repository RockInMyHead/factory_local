import { useState } from 'react';

const cleanPart = (value: string) => value.trim().replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 12).toUpperCase();

export default function WarehouseAddressExample() {
  const [zone, setZone] = useState('А');
  const [rack, setRack] = useState('03');
  const [tier, setTier] = useState('2');
  const [cell, setCell] = useState('04');
  const address = [zone, rack, tier, cell].map(cleanPart).filter(Boolean).join('–');

  return <section className="warehouse-solution__address-tool" aria-labelledby="address-example-title">
    <div>
      <p className="warehouse-solution__eyebrow">ПРАКТИЧЕСКИЙ ПРИМЕР</p>
      <h2 id="address-example-title">Соберите адрес ячейки</h2>
      <p>Введите обозначения своего участка, чтобы увидеть, как может выглядеть единый адрес. Это пример схемы маркировки, а не запись в вашем складе: перед печатью согласуйте правила с командой и проверьте уникальность адресов.</p>
      <div className="warehouse-solution__address-fields">
        <label>Зона<input value={zone} onChange={event => setZone(event.target.value)} maxLength={12} placeholder="А" autoComplete="off"/></label>
        <label>Стеллаж<input value={rack} onChange={event => setRack(event.target.value)} maxLength={12} placeholder="03" autoComplete="off"/></label>
        <label>Ярус<input value={tier} onChange={event => setTier(event.target.value)} maxLength={12} placeholder="2" autoComplete="off"/></label>
        <label>Ячейка<input value={cell} onChange={event => setCell(event.target.value)} maxLength={12} placeholder="04" autoComplete="off"/></label>
      </div>
    </div>
    <div className="warehouse-solution__address-result">
      <span>ПРИМЕР АДРЕСА</span>
      <output aria-live="polite">{address || 'Заполните хотя бы одно поле'}</output>
      <p>Нанесите обозначение на физическое место и используйте то же имя в карточке стеллажа или ячейки.</p>
      <a href="/downloads/warehouse-launch-checklist.txt" download>Скачать чек-лист запуска ↗</a>
    </div>
  </section>;
}
