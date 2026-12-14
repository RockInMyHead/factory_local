import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapPin, Search, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import './CitySelector.css';

const STORAGE_KEY = 'open-factory-city';
const POPULAR = ['Москва', 'Санкт-Петербург', 'Екатеринбург', 'Нижний Новгород', 'Казань', 'Новосибирск', 'Краснодар', 'Уфа'];
const CITIES = [...POPULAR, 'Абакан', 'Азов', 'Александров', 'Альметьевск', 'Анапа', 'Ангарск', 'Арзамас', 'Армавир', 'Архангельск', 'Астрахань', 'Барнаул', 'Белгород', 'Брянск', 'Великий Новгород', 'Владивосток', 'Владимир', 'Волгоград', 'Вологда', 'Воронеж', 'Дзержинск', 'Иваново', 'Ижевск', 'Иркутск', 'Йошкар-Ола', 'Калининград', 'Калуга', 'Кемерово', 'Киров', 'Кострома', 'Красноярск', 'Курган', 'Курск', 'Липецк', 'Магнитогорск', 'Мурманск', 'Набережные Челны', 'Нальчик', 'Нижневартовск', 'Нижнекамск', 'Новокузнецк', 'Новороссийск', 'Омск', 'Оренбург', 'Орёл', 'Пенза', 'Пермь', 'Петрозаводск', 'Псков', 'Ростов-на-Дону', 'Рязань', 'Самара', 'Саранск', 'Саратов', 'Смоленск', 'Сочи', 'Ставрополь', 'Сургут', 'Сыктывкар', 'Таганрог', 'Тамбов', 'Тверь', 'Тольятти', 'Томск', 'Тула', 'Тюмень', 'Улан-Удэ', 'Ульяновск', 'Хабаровск', 'Чебоксары', 'Челябинск', 'Череповец', 'Ярославль'];
const normalize = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е');

export function CitySelector() {
  const [city, setCity] = useState('');
  const [prompt, setPrompt] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && saved.length <= 80) setCity(saved);
      else setPrompt(true);
    } catch { setPrompt(true); }
  }, []);
  const groups = useMemo(() => {
    const result: Record<string, string[]> = {};
    CITIES.filter(name => normalize(name).includes(normalize(query.trim())))
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .forEach(name => (result[name[0]] ??= []).push(name));
    return Object.entries(result);
  }, [query]);
  function select(name: string) {
    setCity(name);
    setPrompt(false);
    setOpen(false);
    setQuery('');
    try { localStorage.setItem(STORAGE_KEY, name); } catch { /* Selection still works without browser storage. */ }
  }
  return (
    <div className="home-city">
      <button className="home-city__trigger" type="button" onClick={() => { setPrompt(false); setOpen(true); }} aria-label={city ? `Ваш город: ${city}. Изменить` : 'Выбрать город'}>
        <MapPin size={16} aria-hidden="true" /><span>{city || 'Ваш город'}</span>
      </button>
      {prompt && createPortal(<div className="home-city__prompt" role="region" aria-label="Подтверждение города">
        <button className="home-city__dismiss" type="button" aria-label="Закрыть подсказку" onClick={() => setPrompt(false)}><X size={16} /></button>
        <MapPin className="home-city__pin" size={22} aria-hidden="true" />
        <p>Вы в Москве?</p>
        <div className="home-city__choices">
          <button type="button" onClick={() => select('Москва')}>Да, всё верно</button>
          <button type="button" onClick={() => { setPrompt(false); setOpen(true); }}>Другой город</button>
        </div>
      </div>, document.body)}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="home-city__modal">
          <DialogTitle>Выберите город</DialogTitle>
          <DialogDescription>Укажите город, в котором находится ваш склад.</DialogDescription>
          <label className="home-city__search"><Search size={20} aria-hidden="true" />
            <input aria-label="Поиск города" placeholder="Название города" value={query} maxLength={80} onChange={event => setQuery(event.target.value)} />
          </label>
          <div className="home-city__popular" aria-label="Популярные города">{POPULAR.map(name => <button type="button" key={name} onClick={() => select(name)} aria-pressed={city === name}>{name}</button>)}</div>
          <div className="home-city__list">
            {groups.map(([letter, names]) => <section key={letter}><h3>{letter}</h3>{names.map(name => <button key={name} type="button" onClick={() => select(name)} aria-pressed={city === name}>{name}</button>)}</section>)}
            {groups.length === 0 && <p className="home-city__empty">Город не найден в списке.</p>}
          </div>
          {query.trim() && !CITIES.some(name => normalize(name) === normalize(query.trim())) && <button className="home-city__custom" type="button" onClick={() => select(query.trim())}>Выбрать «{query.trim()}»</button>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
