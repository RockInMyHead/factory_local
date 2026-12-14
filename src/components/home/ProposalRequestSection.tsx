import { useState, type FormEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import './ProposalRequestSection.css';
import { trackHomeStage } from '@/lib/homeAnalytics';

export function ProposalRequestSection() {
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/proposal-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: data.get('name'),
          contact: data.get('contact'),
          company: data.get('company'),
          needs: data.get('needs'),
          website: data.get('website'),
          consent: data.get('consent') === 'on',
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Не удалось отправить заявку. Попробуйте позже.');
      trackHomeStage('proposal_success');
      form.reset();
      setSubmitted(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось отправить заявку. Попробуйте позже.');
    } finally {
      setPending(false);
    }
  };

  return (
    <section id="proposal" className="home-proposal" aria-labelledby="home-proposal-title">
      <div className="home-proposal__copy">
        <span className="home-proposal__accent" aria-hidden="true" />
        <h2 id="home-proposal-title">За 30 дней покажем,<br /><span>где склад теряет время и деньги.</span></h2>
        <p>Подключим один участок, оцифруем перемещения и дадим отчёт по потерям/поиску/простоям. Без замены 1С и текущей WMS.</p>
      </div>
      <div className="home-proposal__panel">
        {submitted ? (
          <div className="home-proposal__success" role="status">
            <Check aria-hidden="true" />
            <h3>Заявка отправлена</h3>
            <p>Мы свяжемся с вами для уточнения деталей.</p>
          </div>
        ) : (
          <form onSubmit={submit} onChange={() => trackHomeStage('form_start')}>
            <label>Ваше имя<input name="name" type="text" autoComplete="name" minLength={2} maxLength={120} required placeholder="Иван Иванов" /></label>
            <div className="home-proposal__fields">
              <label>Email или телефон<input name="contact" type="text" autoComplete="email" minLength={5} maxLength={200} required placeholder="example@mail.ru" /></label>
              <label>Компания<input name="company" type="text" autoComplete="organization" maxLength={160} placeholder="Название компании" /></label>
            </div>
            <label>Задачи склада<textarea name="needs" rows={3} maxLength={2000} placeholder="Опишите ваш склад и задачу, которую нужно решить..." /></label>
            <div className="home-proposal__honeypot" aria-hidden="true"><label>Сайт<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label></div>
            <label className="home-proposal__consent"><input name="consent" type="checkbox" required /><span>Я ознакомлен(а) с <Link to="/legal/privacy">Политикой конфиденциальности</Link> и даю <Link to="/legal/personal-data">согласие на обработку персональных данных</Link>.</span></label>
            {error && <p className="home-proposal__error" role="alert">{error}</p>}
            <button className="home-proposal__submit" type="submit" disabled={pending}>{pending ? 'Отправляем…' : 'Отправить запрос'}<ArrowRight size={18} aria-hidden="true" /></button>
          </form>
        )}
      </div>
    </section>
  );
}
