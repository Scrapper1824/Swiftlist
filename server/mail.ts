import nodemailer from "nodemailer";
import { config } from "./config.js";

const transport = config.smtp
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

export async function sendPasswordReset(to: string, link: string) {
  if (!transport || !config.smtp) {
    console.log(`[swiftlist] Password reset for ${to}: ${link}  (set SMTP_* to email this instead)`);
    return;
  }
  await transport.sendMail({
    from: config.smtp.from,
    to,
    subject: "Reset your Swiftlist password",
    text: `Someone asked to reset your Swiftlist password. If that was you, open this link within an hour:\n\n${link}\n\nIf not, you can ignore this email.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
      <h2 style="color:#db2777">Reset your Swiftlist password</h2>
      <p>Someone asked to reset your password. If that was you, this link works for one hour:</p>
      <p><a href="${link}" style="display:inline-block;background:#ec4899;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none">Choose a new password</a></p>
      <p style="color:#8a7a85;font-size:14px">If you didn't ask for this, you can ignore this email.</p></div>`,
  });
}
