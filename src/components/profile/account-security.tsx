'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/contexts/i18n-context'
import { createClient } from '@/lib/supabase-client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { securityEvents, securityMessage, type SecurityEvent } from '@/lib/account-security-notifications'

const labels = {
  en: ['Account & security', 'Connected identities', 'Current password', 'New password', 'Confirm password', 'Change password', 'Reset password', 'Sign out other sessions', 'Recovery', 'Change successful.', 'Action failed. Sign in again or try later.', 'Passwords must match and contain at least 6 characters.', 'Password sign-in is unavailable. Use your connected provider.'],
  de: ['Konto & Sicherheit', 'Verbundene Identitäten', 'Aktuelles Passwort', 'Neues Passwort', 'Passwort bestätigen', 'Passwort ändern', 'Passwort zurücksetzen', 'Andere Sitzungen abmelden', 'Kontowiederherstellung', 'Erfolgreich geändert.', 'Aktion fehlgeschlagen. Erneut anmelden oder später versuchen.', 'Passwörter müssen übereinstimmen und mindestens 6 Zeichen haben.', 'Passwort-Anmeldung nicht verfügbar. Verwende deinen Anbieter.'],
  ru: ['Аккаунт и безопасность', 'Подключенные способы входа', 'Текущий пароль', 'Новый пароль', 'Подтвердите пароль', 'Изменить пароль', 'Сбросить пароль', 'Выйти на других устройствах', 'Восстановление', 'Изменения сохранены.', 'Ошибка. Войдите заново или попробуйте позже.', 'Пароли должны совпадать и содержать минимум 6 символов.', 'Вход по паролю недоступен. Используйте провайдера.'],
  tr: ['Hesap ve güvenlik', 'Bağlı kimlikler', 'Mevcut parola', 'Yeni parola', 'Parolayı doğrula', 'Parolayı değiştir', 'Parolayı sıfırla', 'Diğer oturumları kapat', 'Kurtarma', 'Başarılı.', 'İşlem başarısız. Tekrar giriş yapın veya sonra deneyin.', 'Parolalar eşleşmeli ve en az 6 karakter olmalı.', 'Parolayla giriş yok. Bağlı sağlayıcıyı kullanın.'],
  uk: ['Обліковий запис і безпека', 'Підключені способи входу', 'Поточний пароль', 'Новий пароль', 'Підтвердьте пароль', 'Змінити пароль', 'Скинути пароль', 'Вийти з інших сеансів', 'Відновлення', 'Успішно змінено.', 'Помилка. Увійдіть знову або спробуйте пізніше.', 'Паролі мають збігатися і містити щонайменше 6 символів.', 'Вхід за паролем недоступний. Використайте провайдера.'],
  pl: ['Konto i bezpieczeństwo', 'Połączone tożsamości', 'Obecne hasło', 'Nowe hasło', 'Potwierdź hasło', 'Zmień hasło', 'Zresetuj hasło', 'Wyloguj inne sesje', 'Odzyskiwanie', 'Zmieniono pomyślnie.', 'Błąd. Zaloguj się ponownie lub spróbuj później.', 'Hasła muszą być zgodne i mieć co najmniej 6 znaków.', 'Logowanie hasłem niedostępne. Użyj dostawcy.'],
  fr: ['Compte et sécurité', 'Identités associées', 'Mot de passe actuel', 'Nouveau mot de passe', 'Confirmer le mot de passe', 'Changer le mot de passe', 'Réinitialiser le mot de passe', 'Déconnecter les autres sessions', 'Récupération', 'Modification réussie.', 'Échec. Reconnectez-vous ou réessayez plus tard.', 'Les mots de passe doivent correspondre et contenir au moins 6 caractères.', 'Connexion par mot de passe indisponible. Utilisez votre fournisseur.'],
}

export function AccountSecurity() {
  const { locale } = useI18n()
  const l = labels[locale as keyof typeof labels] ?? labels.en
  const [providers, setProviders] = useState<string[]>([])
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [events, setEvents] = useState<Array<{ id: string; event: SecurityEvent; created_at: string }>>([])
  useEffect(() => {
    void fetch('/api/account/security-notifications', { cache: 'no-store' }).then(async response => {
      if (response.ok) {
        const data = await response.json() as { notifications: typeof events }
        setEvents(data.notifications.filter(item => securityEvents.includes(item.event)))
      }
    }).catch(() => {})
    void createClient().auth.getUserIdentities().then(({ data }) => {
      setProviders([...new Set(data?.identities.map(identity => identity.provider) ?? [])])
    })
  }, [])

  async function changePassword(event: React.FormEvent) {
    event.preventDefault()
    if (password.length < 6 || password !== confirm) { setMessage(l[11]); return }
    setBusy(true)
    setMessage('')
    try {
      const auth = createClient().auth
      const { data: { user }, error } = await auth.getUser()
      if (error || !user?.email || !providers.includes('email')) throw new Error()
      const verified = await auth.signInWithPassword({ email: user.email, password: current })
      if (verified.error || verified.data.user?.id !== user.id) throw new Error()
      const result = await auth.updateUser({ password })
      if (result.error) throw new Error()
      setCurrent(''); setPassword(''); setConfirm(''); setMessage(l[9])
    } catch { setMessage(l[10]) } finally { setBusy(false) }
  }

  async function signOutOthers() {
    setBusy(true)
    try {
      const { error } = await createClient().auth.signOut({ scope: 'others' })
      setMessage(error ? l[10] : l[9])
    } catch { setMessage(l[10]) } finally { setBusy(false) }
  }

  return <Card className="overflow-hidden lg:col-span-2">
    <CardHeader><CardTitle>{l[0]}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm">{l[1]}: {providers.map(p => p === 'google' ? 'Google' : p === 'facebook' ? 'Facebook' : p === 'email' ? 'Email' : p).join(', ') || '...'}</p>
      {providers.includes('email') ? <form onSubmit={changePassword} className="grid max-w-xl gap-3">
        {[[l[2], current, setCurrent, 'current-password'], [l[3], password, setPassword, 'new-password'], [l[4], confirm, setConfirm, 'new-password']].map(([label, value, setter, autocomplete], index) =>
          <label key={index} className="grid gap-1 text-sm">{label as string}<input type="password" required autoComplete={autocomplete as string} value={value as string} onChange={e => (setter as (v: string) => void)(e.target.value)} className="rounded-md border px-3 py-2" /></label>)}
        <Button type="submit" disabled={busy}>{l[5]}</Button>
      </form> : providers.length > 0 && <p className="text-sm">{l[12]}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void signOutOthers()}>{l[7]}</Button>
        <Link className="text-sm text-primary underline" href="/reset-password">{l[6]}</Link>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
      {events.length > 0 && <div className="border-t pt-3">
        <h3 className="text-sm font-medium">{securityMessage('password_changed', locale).heading}</h3>
        <ul className="divide-y text-sm">{events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-2">
          <span>{securityMessage(event.event, locale).title}</span><time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString(locale)}</time>
        </li>)}</ul>
      </div>}
    </CardContent>
  </Card>
}
