import nodemailer from "nodemailer";
import { randomBytes, createHash } from "node:crypto";
import { getSmtpConfig } from "./verificationEmail.js";
import { DAY } from "./productLifecycle.js";
// Draft copy: dispatch remains disabled until the owner enables approved templates.
export async function runProductEmails(
  db,
  product,
  {
    send,
    now = Date.now(),
    appUrl = process.env.PUBLIC_APP_URL || "https://open-factory.ru",
  } = {},
) {
  const transport = send ? null : getSmtpConfig();
  if (!send && !transport) return;
  const deliver =
    send ??
    ((mail) =>
      nodemailer
        .createTransport(transport)
        .sendMail({
          ...mail,
          from: process.env.MAIL_FROM || process.env.SMTP_USER,
        }));
  const users = db
    .prepare(
      `SELECT u.id,u.login,u.company_id,a.*,c.enabled FROM users u JOIN product_accounts a ON a.company_id=u.company_id JOIN product_consents c ON c.user_id=u.id WHERE c.enabled=1 AND a.is_internal=0`,
    )
    .all();
  for (const user of users) {
    const jobs = [];
    if (!user.activated_at) {
      for (const day of [1, 3, 7])
        if (now() >= user.registered_at + day * DAY)
          jobs.push({
            kind: `onboarding_${day}`,
            subject: "Первые шаги в Open Factory",
            text: "Продолжите настройку склада: поставьте стеллаж, добавьте товар и найдите его через поиск.",
          });
    }
    const s = product.status(user.company_id);
    if (!s.plan && [1, 3].includes(s.daysLeft))
      jobs.push({
        kind: `trial_${user.trial_ends_at}_${s.daysLeft}`,
        subject: "Пробный период Open Factory",
        text: `Пробный период закончится через ${s.daysLeft} ${s.daysLeft === 1 ? "день" : "дня"}. Данные сохранятся. Выберите тариф, чтобы продолжить работу`,
        days: s.daysLeft,
      });
    // Only the latest due onboarding message; no burst of historical emails on startup.
    const onboarding = jobs
      .filter((j) => j.kind.startsWith("onboarding_"))
      .at(-1);
    for (const job of jobs.filter(
      (j) => !j.kind.startsWith("onboarding_") || j === onboarding,
    )) {
      if (
        db
          .prepare(
            "SELECT 1 FROM product_email_deliveries WHERE user_id=? AND kind=?",
          )
          .get(user.id, job.kind)
      )
        continue;
      if (
        !db
          .prepare("SELECT enabled FROM product_consents WHERE user_id=?")
          .get(user.id)?.enabled
      )
        break;
      const token = randomBytes(32).toString("hex"),
        hash = createHash("sha256").update(token).digest("hex");
      db.prepare(
        "UPDATE product_consents SET unsubscribe_hash=? WHERE user_id=?",
      ).run(hash, user.id);
      // Reusing a stable token would require storing plaintext. Keep previous links valid via a token table.
      db.prepare(
        "INSERT INTO product_email_tokens(hash,user_id) VALUES(?,?)",
      ).run(hash, user.id);
      await deliver({
        to: user.login,
        subject: job.subject,
        text: `${job.text}\n\nОткрыть склад: ${appUrl}/api/product/email-click/${token}\n\nОтписаться: ${appUrl}/api/product/unsubscribe/${token}`,
      });
      db.prepare(
        "INSERT OR IGNORE INTO product_email_deliveries(user_id,kind,sent_at) VALUES(?,?,?)",
      ).run(user.id, job.kind, now());
      product.record(
        { id: user.id, companyId: user.company_id },
        "email_sent",
        { kind: job.kind },
      );
      if (job.days)
        product.record(
          { id: user.id, companyId: user.company_id },
          "trial_reminder_sent",
          { days_left: job.days, channel: "email" },
        );
    }
  }
}
export function startProductEmails(db, product) {
  if (process.env.ONBOARDING_EMAIL_ENABLED !== "true") return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runProductEmails(db, product);
    } catch (e) {
      console.error("Onboarding email delivery failed", e);
    } finally {
      running = false;
    }
  };
  const interval = setInterval(() => void tick(), 60000);
  interval.unref();
  void tick();
  return interval;
}
