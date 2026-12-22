export const securityEvents = ['email_requested', 'email_completed', 'password_changed', 'recovery_requested', 'recovery_approved', 'recovery_rejected', 'recovery_completed', 'identity_connected', 'identity_disconnected'] as const
export type SecurityEvent = typeof securityEvents[number]
export type SecurityLocale = 'en' | 'de' | 'ru' | 'tr' | 'uk' | 'pl' | 'fr'

// Order follows securityEvents. No event payload is interpolated into email content.
const messages: Record<SecurityLocale, [string, string, ...string[]]> = {
  en: ['Account security', 'If you did not initiate this change, secure your account and contact support.', 'Email change requested', 'Email change completed', 'Password changed', 'Recovery requested', 'Recovery approved', 'Recovery rejected', 'Recovery completed', 'Identity connected', 'Identity disconnected'],
  de: ['Kontosicherheit', 'Falls du diese Änderung nicht veranlasst hast, sichere dein Konto und kontaktiere den Support.', 'E-Mail-Änderung angefragt', 'E-Mail-Änderung abgeschlossen', 'Passwort geändert', 'Wiederherstellung angefragt', 'Wiederherstellung genehmigt', 'Wiederherstellung abgelehnt', 'Wiederherstellung abgeschlossen', 'Identität verbunden', 'Identität getrennt'],
  ru: ['Безопасность аккаунта', 'Если вы не инициировали это изменение, защитите аккаунт и обратитесь в поддержку.', 'Запрошена смена email', 'Email изменён', 'Пароль изменён', 'Запрошено восстановление', 'Восстановление одобрено', 'В восстановлении отказано', 'Восстановление завершено', 'Способ входа подключён', 'Способ входа отключён'],
  tr: ['Hesap güvenliği', 'Bu değişikliği siz yapmadıysanız hesabınızı güvene alın ve destekle iletişime geçin.', 'E-posta değişikliği istendi', 'E-posta değişikliği tamamlandı', 'Parola değiştirildi', 'Kurtarma istendi', 'Kurtarma onaylandı', 'Kurtarma reddedildi', 'Kurtarma tamamlandı', 'Kimlik bağlandı', 'Kimlik bağlantısı kaldırıldı'],
  uk: ['Безпека облікового запису', 'Якщо ви не ініціювали цю зміну, захистіть обліковий запис і зверніться до підтримки.', 'Запитано зміну email', 'Email змінено', 'Пароль змінено', 'Запитано відновлення', 'Відновлення схвалено', 'У відновленні відмовлено', 'Відновлення завершено', 'Ідентичність підключено', 'Ідентичність відключено'],
  pl: ['Bezpieczeństwo konta', 'Jeśli nie zainicjowano tej zmiany, zabezpiecz konto i skontaktuj się z pomocą.', 'Zażądano zmiany emaila', 'Zmieniono email', 'Zmieniono hasło', 'Zażądano odzyskania', 'Odzyskanie zatwierdzone', 'Odzyskanie odrzucone', 'Odzyskanie zakończone', 'Tożsamość połączona', 'Tożsamość odłączona'],
  fr: ['Sécurité du compte', 'Si vous n’avez pas initié ce changement, sécurisez votre compte et contactez le support.', 'Modification email demandée', 'Email modifié', 'Mot de passe modifié', 'Récupération demandée', 'Récupération approuvée', 'Récupération refusée', 'Récupération terminée', 'Identité associée', 'Identité dissociée'],
}

export function securityMessage(event: SecurityEvent, locale: string) {
  const copy = Object.hasOwn(messages, locale) ? messages[locale as SecurityLocale] : messages.en
  return { heading: copy[0], advice: copy[1], title: copy[securityEvents.indexOf(event) + 2] }
}
