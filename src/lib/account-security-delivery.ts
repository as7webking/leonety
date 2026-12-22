import 'server-only'
import nodemailer from 'nodemailer'
import { sendEmail } from './email/send-email'
import { securityMessage, type SecurityEvent } from './account-security-notifications'

export async function deliverSecurityEmail(input: { id: string; recipient: string; event: SecurityEvent; locale: string }) {
  const { heading, title, advice } = securityMessage(input.event, input.locale)
  const text = `${heading}: ${title}\n\n${advice}`
  const html = `<p>${heading}: ${title}</p><p>${advice}</p>`
  // Mailpit is opt-in and loopback-only; never fall back to a real provider in this mode.
  if (process.env.SECURITY_MAILPIT === 'true') {
    const url = new URL(process.env.SECURITY_MAILPIT_URL ?? 'http://127.0.0.1:54325')
    const database = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'about:blank')
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
      || database.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(database.hostname)
      || !input.recipient.toLowerCase().endsWith('.test')
      || process.env.NODE_ENV === 'production' || process.env.LEONETY_DEPLOYMENT_ENV !== 'local') return null
    const transport = nodemailer.createTransport({ host: url.hostname, port: Number(url.port || 54325), secure: false, ignoreTLS: true })
    const result = await transport.sendMail({ from: 'security@leonety.test', to: input.recipient, subject: `${heading}: ${title}`, text, html, messageId: `<security-${input.id}@leonety.test>` })
    return result.messageId as string
  }
  const result = await sendEmail({ to: input.recipient, subject: `${heading}: ${title}`, text, html, category: 'account_security', idempotencyKey: `account-security/${input.id}` })
  return result.ok ? result.providerMessageId : null
}
