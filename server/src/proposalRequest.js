const clean = (value) => String(value ?? '').trim().replace(/[\u0000-\u001f\u007f]/g, ' ');

export function validateProposalRequest(body) {
  const name = clean(body?.name);
  const contact = clean(body?.contact);
  const company = clean(body?.company);
  const needs = clean(body?.needs);
  const website = clean(body?.website);
  if (website) return { honeypot: true };
  if (body?.consent !== true) return { error: 'Необходимо согласие на обработку данных' };
  if (name.length < 2 || name.length > 120) return { error: 'Укажите имя (от 2 до 120 символов)' };
  if (contact.length < 5 || contact.length > 200 || !(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || /^[+\d\s()\-]{5,30}$/.test(contact))) {
    return { error: 'Укажите корректный email или телефон' };
  }
  if (company.length > 160 || needs.length > 2000) return { error: 'Слишком длинный текст заявки' };
  return { data: { name, contact, company, needs } };
}
