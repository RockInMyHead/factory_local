export function printerErrorMessage(error: unknown): string {
  const e=error as Error;
  if(e?.name==='NotFoundError'||e?.name==='AbortError')return 'Принтер не выбран. Скачайте этикетку или выберите принтер';
  if(typeof navigator==='undefined'||!(navigator as Navigator & {usb?:unknown}).usb)return 'Ваш браузер не поддерживает печать по USB. Используйте обычную печать или браузер Chrome/Edge';
  if(e?.name==='NetworkError')return 'Термопринтер не найден. Подключите принтер по USB или распечатайте этикетку через обычную печать';
  return 'Не удалось напечатать. Скачайте этикетку и распечатайте её';
}
