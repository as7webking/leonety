'use client'

import { useRef, type ReactNode } from 'react'
import { Eye, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'
import styles from './editor-preview.module.css'

export const editorLabels = {
  en: ['Preview', 'Save draft', 'Issue invoice', 'Discard unsaved changes?'],
  de: ['Vorschau', 'Entwurf speichern', 'Rechnung ausstellen', 'Ungespeicherte Änderungen verwerfen?'],
  ru: ['Предпросмотр', 'Сохранить черновик', 'Выставить счёт', 'Отменить несохранённые изменения?'],
  uk: ['Перегляд', 'Зберегти чернетку', 'Виставити рахунок', 'Відхилити незбережені зміни?'],
  tr: ['Önizleme', 'Taslağı kaydet', 'Fatura düzenle', 'Kaydedilmemiş değişiklikler silinsin mi?'],
  pl: ['Podgląd', 'Zapisz szkic', 'Wystaw fakturę', 'Odrzucić niezapisane zmiany?'],
  fr: ['Aperçu', 'Enregistrer le brouillon', 'Émettre la facture', 'Abandonner les modifications non enregistrées ?'],
}

export function EditorPreview({ children, draft }: { children: ReactNode; draft: boolean }) {
  const { t, locale } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const label = editorLabels[locale][0]
  const title = draft ? label + ' · ' + t('invoices.status.draft') : label
  return <>
    <Button size="sm" type="button" variant="outline" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      <Eye aria-hidden="true" className="size-4" />{label}
    </Button>
    <dialog ref={dialog} aria-labelledby="invoice-preview-title" className="fixed inset-0 m-auto max-h-[92dvh] w-[min(94vw,800px)] rounded-lg backdrop:bg-slate-950/40">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-2">
        <h2 className="font-semibold" id="invoice-preview-title">{title}</h2>
        <Button type="button" size="sm" variant="outline" aria-label={t('common.cancel')} onClick={() => dialog.current?.close()}><X className="size-4" /></Button>
      </div>
      <div className={styles.document}>{children}</div>
    </dialog>
  </>
}

export function PreviewSheet({ children }: { children: ReactNode }) {
  return <div className={styles.document}>{children}</div>
}
