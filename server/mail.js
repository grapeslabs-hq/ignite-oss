// Outgoing mail through your own SMTP server (SMTP_HOST, MAIL_FROM, ...: .env.example). Without SMTP_HOST nothing is
// sent and every message counts as "skipped". The pictures an email shows travel inside it (server/mail-frame.js).
import { createHash } from 'node:crypto'
import { createTransport } from 'nodemailer'
import { mailImages } from './mail-html.js'

const NAME = 'Ignite'

/**
 * The mailer. send() answers { status, tried? }: 'sent' (the SMTP server accepted it), 'failed' (it refused it for good:
 * a 5xx answer), 'retry' (it could not be reached or asked to try later) or 'skipped' (email is off).
 * `smtp`: readConfig().smtp, or null.
 */
export function createMailer({ smtp = null, replyTo = '', transport = null, log = console } = {}) {
  const out = transport || (smtp && createTransport({
    // without TLS from the start, insist on STARTTLS: else whoever sits in between can remove it and read along
    host: smtp.host, port: smtp.port, secure: smtp.secure, requireTLS: !smtp.secure && !!smtp.requireTls,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.password } } : {}),
    connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 30e3,
  }))
  const from = smtp?.from || ''
  return {
    enabled: !!out,
    async send({ to, subject, text, html, idempotencyKey }) {
      if (!out) return { status: 'skipped' }
      // The same message keeps the same Message-ID on a retry, so a mail server that did take it can recognise it.
      const id = idempotencyKey && `<${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}@${from.split('@')[1] || 'ignite'}>`
      const attachments = html ? mailImages.attachments(html) : []
      try {
        await out.sendMail({
          from: { name: NAME, address: from }, to, subject, text: `${text}\n\n-- \n${NAME}`, ...(html ? { html } : {}),
          ...(attachments.length ? { attachments } : {}), ...(replyTo ? { replyTo } : {}), ...(id ? { messageId: id } : {}),
        })
        return { status: 'sent' }
      } catch (e) {
        const code = Number(e.responseCode) || 0
        // no address and no body in the log
        log.warn(`ignite: the mail server did not take an email (${e.code || 'error'}${code ? ` ${code}` : ''})`)
        // a wrong password (EAUTH) or no TLS (ETLS) is the operator's to fix: keep the message and try again
        return code >= 500 && e.code !== 'EAUTH' && e.code !== 'ETLS' ? { status: 'failed' } : { status: 'retry', tried: true }
      }
    },
  }
}
