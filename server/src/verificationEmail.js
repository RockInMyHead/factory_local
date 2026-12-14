import nodemailer from 'nodemailer';

const BG = '#181818';
const TEXT = '#EBDCC4';
const MUTED = '#B6A596';
const ACCENT = '#DC9F85';
const BORDER = '#66473B';
const DEEP = '#35211A';

/**
 * HTML-письмо в визуальном ключе лендинга: тёмный фон, терракотовый акцент, типографика.
 */
export function buildVerificationEmailHtml({ code, login, appUrl }) {
  const safeLogin = String(login).replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const digits = String(code).padStart(6, '0').split('');
  const digitCells = digits
    .map(
      (d) =>
        `<td style="padding:4px 6px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:28px;font-weight:700;letter-spacing:0.08em;color:${ACCENT};background:${DEEP};border:1px solid ${BORDER};border-radius:4px;">${d}</td>`,
    )
    .join('<td width="8"></td>');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Подтверждение почты</title>
</head>
<body style="margin:0;padding:0;background:${BG};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${BG};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;border:1px solid ${BORDER};border-radius:6px;overflow:hidden;background:#141414;">
          <tr>
            <td style="padding:28px 28px 8px 28px;border-bottom:1px solid ${DEEP};">
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:11px;letter-spacing:0.35em;text-transform:uppercase;color:${MUTED};">SD—PROTOCOL</p>
              <h1 style="margin:12px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:400;letter-spacing:0.02em;color:${TEXT};line-height:1.2;">Подтверждение почты</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.65;color:${MUTED};">
              Здравствуйте.<br><br>
              Вы регистрируетесь в системе <span style="color:${TEXT};">Умный склад</span> для адреса <strong style="color:${TEXT};font-weight:500;">${safeLogin}</strong>.
              Введите код из шести цифр на странице входа:
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 28px 28px 28px;">
              <table role="presentation" cellspacing="0" cellpadding="0" align="center">
                <tr>${digitCells}</tr>
              </table>
              <p style="margin:20px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:${DEEP};letter-spacing:0.12em;text-transform:uppercase;">Код действителен 15 минут</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;line-height:1.6;color:${DEEP};">
              Если вы не создавали аккаунт, проигнорируйте это письмо.
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px 28px;border-top:1px solid ${DEEP};">
              <a href="${appUrl}" style="display:inline-block;margin-top:20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:${ACCENT};text-decoration:none;border-bottom:1px solid ${BORDER};padding-bottom:2px;">На сайт</a>
            </td>
          </tr>
        </table>
        <p style="margin:24px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:${DEEP};letter-spacing:0.06em;">INVITE ONLY · умный склад</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  if (!host) return null;
  return { host, port, secure, auth: user && pass ? { user, pass } : undefined };
}

/**
 * @returns {{ ok: boolean, devLog?: string }}
 */
export async function sendVerificationEmail({ to, code, login }) {
  const appUrl = (process.env.PUBLIC_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  const from = process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@localhost';
  const subject = 'Код подтверждения — Умный склад';
  const html = buildVerificationEmailHtml({ code, login, appUrl });

  const cfg = getSmtpConfig();
  if (!cfg) {
    const devLog = `[email] SMTP не настроен (SMTP_HOST). Код для ${to}: ${code}`;
    console.warn(devLog);
    return { ok: true, devLog };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
  });

  await transporter.sendMail({
    from: `"Умный склад" <${from}>`,
    to,
    subject,
    text: `Код подтверждения: ${code}. Действителен 15 минут. Регистрация: ${login}`,
    html,
  });

  return { ok: true };
}

/**
 * Письмо со ссылкой на сброс пароля (кнопка в стиле сайта).
 */
export function buildPasswordResetEmailHtml({ login, resetUrl }) {
  const safeLogin = String(login).replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeUrl = String(resetUrl).replace(/"/g, '&quot;');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Сброс пароля</title>
</head>
<body style="margin:0;padding:0;background:${BG};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${BG};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;border:1px solid ${BORDER};border-radius:6px;overflow:hidden;background:#141414;">
          <tr>
            <td style="padding:28px 28px 8px 28px;border-bottom:1px solid ${DEEP};">
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:11px;letter-spacing:0.35em;text-transform:uppercase;color:${MUTED};">SD—PROTOCOL</p>
              <h1 style="margin:12px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:400;letter-spacing:0.02em;color:${TEXT};line-height:1.2;">Сброс пароля</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.65;color:${MUTED};">
              Здравствуйте.<br><br>
              Для учётной записи <strong style="color:${TEXT};font-weight:500;">${safeLogin}</strong> запрошена смена пароля в <span style="color:${TEXT};">Умный склад</span>.
              Нажмите кнопку ниже — откроется страница, где можно задать новый пароль.
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 28px 28px 28px;">
              <table role="presentation" cellspacing="0" cellpadding="0" align="center">
                <tr>
                  <td style="border-radius:4px;background:${ACCENT};">
                    <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:${BG};text-decoration:none;">Изменить пароль</a>
                  </td>
                </tr>
              </table>
              <p style="margin:20px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:${DEEP};letter-spacing:0.08em;">Ссылка действительна 1 час</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;line-height:1.6;color:${DEEP};">
              Если вы не запрашивали сброс, проигнорируйте это письмо — пароль не изменится.
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px 28px;border-top:1px solid ${DEEP};">
              <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:${DEEP};word-break:break-all;">
                Не открывается кнопка? Скопируйте ссылку в браузер:<br>
                <span style="color:${MUTED};">${String(resetUrl).replace(/</g, '&lt;')}</span>
              </p>
            </td>
          </tr>
        </table>
        <p style="margin:24px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:${DEEP};letter-spacing:0.06em;">INVITE ONLY · умный склад</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * @returns {{ ok: boolean, devLog?: string }}
 */
export async function sendPasswordResetEmail({ to, login, resetUrl }) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@localhost';
  const subject = 'Сброс пароля — Умный склад';
  const html = buildPasswordResetEmailHtml({ login, resetUrl });

  const cfg = getSmtpConfig();
  if (!cfg) {
    const devLog = `[email] SMTP не настроен. Сброс пароля для ${to}: ${resetUrl}`;
    console.warn(devLog);
    return { ok: true, devLog };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
  });

  await transporter.sendMail({
    from: `"Умный склад" <${from}>`,
    to,
    subject,
    text: `Сброс пароля для ${login}. Перейдите по ссылке (действительна 1 час): ${resetUrl}`,
    html,
  });

  return { ok: true };
}
