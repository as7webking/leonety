'use client'

import { useEffect, useState } from 'react'
import { useI18n } from '@/contexts/i18n-context'
import { createClient } from '@/lib/supabase-client'

// Keys: change, verified, unverified, pending, send, sent, reauth, failed, rate, invalid, resend.
const labels = {
  en: ['Change email', 'Verified', 'Unverified', 'Pending confirmation', 'Send confirmation', 'Check your email to confirm the change.', 'Sign in again before changing your email.', 'Email change could not be requested.', 'Too many requests. Try later.', 'Enter a different valid email.', 'Resend confirmation'],
  de: ['E-Mail ändern', 'Verifiziert', 'Nicht verifiziert', 'Bestätigung ausstehend', 'Bestätigung senden', 'Bitte bestätige die Änderung per E-Mail.', 'Bitte erneut anmelden.', 'Änderung konnte nicht angefordert werden.', 'Zu viele Anfragen. Später versuchen.', 'Andere gültige E-Mail eingeben.', 'Erneut senden'],
  ru: ['Изменить email', 'Подтверждён', 'Не подтверждён', 'Ожидает подтверждения', 'Отправить подтверждение', 'Подтвердите изменение по email.', 'Войдите заново.', 'Не удалось запросить изменение.', 'Слишком много запросов. Попробуйте позже.', 'Введите другой корректный email.', 'Отправить повторно'],
  tr: ['E-postayı değiştir', 'Doğrulandı', 'Doğrulanmadı', 'Onay bekleniyor', 'Onay gönder', 'Değişikliği e-posta ile onaylayın.', 'Tekrar giriş yapın.', 'Değişiklik istenemedi.', 'Çok fazla istek. Daha sonra deneyin.', 'Farklı geçerli e-posta girin.', 'Tekrar gönder'],
  uk: ['Змінити email', 'Підтверджено', 'Не підтверджено', 'Очікує підтвердження', 'Надіслати підтвердження', 'Підтвердьте зміну через email.', 'Увійдіть знову.', 'Не вдалося запитати зміну.', 'Забагато запитів. Спробуйте пізніше.', 'Введіть інший коректний email.', 'Надіслати повторно'],
  pl: ['Zmień email', 'Zweryfikowany', 'Niezweryfikowany', 'Oczekuje na potwierdzenie', 'Wyślij potwierdzenie', 'Potwierdź zmianę przez email.', 'Zaloguj się ponownie.', 'Nie udało się zgłosić zmiany.', 'Zbyt wiele żądań. Spróbuj później.', 'Podaj inny poprawny email.', 'Wyślij ponownie'],
  fr: ['Modifier l’adresse', 'Vérifiée', 'Non vérifiée', 'Confirmation en attente', 'Envoyer la confirmation', 'Confirmez la modification par e-mail.', 'Reconnectez-vous.', 'Modification impossible.', 'Trop de demandes. Réessayez plus tard.', 'Saisissez une autre adresse valide.', 'Renvoyer'],
}

export function EmailChange() {
  const { locale } = useI18n()
  const l = labels[locale as keyof typeof labels] ?? labels.en
  const [user, setUser] = useState<{ email?: string; email_confirmed_at?: string; new_email?: string }>()
  const [email, setEmail] = useState('')
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void createClient().auth.getUser().then(({ data }) => setUser(data.user ?? undefined))
  }, [])
  async function submit(value: string) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/account/email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: value }),
      })
      const result = await response.json()
      if (!response.ok) {
        setMessage(result.error === 'reauth' ? l[6] : result.error === 'rate' ? l[8] : result.error === 'invalid' ? l[9] : l[7])
        return
      }
      setMessage(l[5])
      setUser((await createClient().auth.getUser()).data.user ?? undefined)
      setOpen(false)
    } catch { setMessage(l[7]) } finally { setBusy(false) }
  }
  return <section className="space-y-2 text-sm">
    <p>{user?.email} {user && ` · ${user.email_confirmed_at ? l[1] : l[2]}`}</p>
    {user?.new_email && <p>{l[3]}: {user.new_email} <button type="button" disabled={busy} onClick={() => void submit(user.new_email!)}>{l[10]}</button></p>}
    <button type="button" className="text-primary underline" onClick={() => setOpen(!open)}>{l[0]}</button>
    {open && <div className="space-y-2">
      <input type="email" aria-label={l[0]} value={email} onChange={e => setEmail(e.target.value)}
        className="w-full rounded-md border border-gray-300 px-3 py-2" />
      <button type="button" disabled={busy || !email} onClick={() => void submit(email)}>{l[4]}</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>
}
