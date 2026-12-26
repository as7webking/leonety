'use client'

import { useState } from 'react'
import { BulkDialog } from '@/components/finance/bulk-dialog'

interface IncomeBulkTitleDialogProps {
  labels: {
    title: string
    warning: string
    changeTitle: string
    titleLabel: string
    titlePlaceholder: string
    titleRequired: string
    cancel: string
    update: string
  }
  error: string
  onCancel: () => void
  onSubmit: (title: string) => Promise<void>
}

export function IncomeBulkTitleDialog({
  labels,
  error,
  onCancel,
  onSubmit,
}: IncomeBulkTitleDialogProps) {
  const [changeTitle, setChangeTitle] = useState(false)
  const [title, setTitle] = useState('')
  return (
    <BulkDialog title={labels.title} action={labels.update} error={error} onCancel={onCancel}
      valid={changeTitle && Boolean(title.trim())} onApply={() => onSubmit(title.trim())}>
      <p className="text-slate-600">{labels.warning}</p>
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" checked={changeTitle} onChange={event => setChangeTitle(event.target.checked)} />
        {labels.changeTitle}
      </label>
      <label className="block space-y-1">
        <span>{labels.titleLabel}</span>
        <input type="text" value={title} onChange={event => setTitle(event.target.value)}
          disabled={!changeTitle} maxLength={160} required placeholder={labels.titlePlaceholder}
          className="w-full rounded-md border px-3 py-2 disabled:bg-slate-100" />
      </label>
    </BulkDialog>
  )
}
