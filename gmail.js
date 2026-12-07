// Gmail access with an App Password (Google Account -> Security -> 2-Step Verification -> App passwords).
// IMAP must be enabled in Gmail settings. Used to read verification codes/links and send mail.
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import { getDb } from './db.js';

function creds() {
  const g = getDb().settings.gmail;
  if (!g.address || !g.appPassword) throw new Error('Gmail is not set up. Open Settings -> Gmail and add your address and app password.');
  return { user: g.address, pass: g.appPassword.replace(/\s+/g, '') };
}

function client() {
  const { user, pass } = creds();
  return new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false });
}

export async function testGmail() {
  const c = client();
  await c.connect();
  await c.logout();
  return true;
}

export async function readMail({ query = '', from = '', subject = '', sinceMinutes = 120, limit = 5 } = {}) {
  const c = client();
  await c.connect();
  const lock = await c.getMailboxLock('INBOX');
  try {
    const since = new Date(Date.now() - Math.max(1, sinceMinutes) * 60000);
    const criteria = { since: new Date(since.getFullYear(), since.getMonth(), since.getDate()) };
    if (from) criteria.from = from;
    if (subject) criteria.subject = subject;
    if (query) criteria.body = query;
    const uids = await c.search(criteria, { uid: true });
    const out = [];
    if (uids && uids.length) {
      const pick = uids.slice(-Math.min(30, limit * 3));
      for await (const msg of c.fetch(pick.join(','), { source: true, internalDate: true }, { uid: true })) {
        if (msg.internalDate && msg.internalDate < since) continue;
        const m = await simpleParser(msg.source);
        const body = (m.text || m.html?.replace(/<[^>]+>/g, ' ') || '').replace(/\s+\n/g, '\n').trim();
        const hay = `${m.subject || ''}\n${body}`;
        const links = [...new Set(hay.match(/https?:\/\/[^\s"'<>)\]]+/g) || [])];
        links.sort((a, b) => Number(/verif|confirm|activate|token|magic|auth/i.test(b)) - Number(/verif|confirm|activate|token|magic|auth/i.test(a)));
        out.push({
          date: m.date?.toISOString(),
          from: m.from?.text,
          subject: m.subject,
          codes: [...new Set(hay.match(/\b\d{4,8}\b/g) || [])].slice(0, 5),
          links: links.slice(0, 8),
          text: body.slice(0, 1200),
        });
      }
    }
    return out.reverse().slice(0, limit);
  } finally {
    lock.release();
    await c.logout().catch(() => {});
  }
}

export async function sendMail({ to, subject, text }) {
  const { user, pass } = creds();
  const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
  const info = await t.sendMail({ from: user, to, subject, text });
  return { sent: true, id: info.messageId };
}
