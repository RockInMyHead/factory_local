export const PUBLIC_ERROR_MESSAGE =
  'Произошла ошибка. Мы знаем о проблеме и занимаемся её решением!';

/**
 * Never expose provider, network, database or request details in the UI.
 * Raw details are useful while developing, but production diagnostics belong
 * in server logs and monitoring rather than in a customer's browser.
 */
export function publicErrorMessage(context: string, error?: unknown) {
  if (import.meta.env.DEV) {
    console.error(context, error);
  }
  return PUBLIC_ERROR_MESSAGE;
}
