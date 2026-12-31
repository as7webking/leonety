'use client'

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Bot, History, Edit3, LifeBuoy, Plus, RefreshCcw, Send, Trash2, X } from 'lucide-react'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { Button } from '@/components/ui/button'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import {
  isRetryingLastUserMessage,
  serializeAssistantChatCache,
  isAssistantRequestInCurrentScope,
  readScopedAssistantChatCache,
  type AssistantChatMessage as ChatMessage,
  type AssistantChatRole as ChatRole,
  type AssistantChatSession as ChatSession,
} from '@/lib/assistant-chat-storage'
import { buildAssistantChatStorageKey, getAssistantErrorKey } from '@/lib/assistant-context'
import { ASSISTANT_MAX_CONTEXT_MESSAGES, normalizeAssistantMessagesForRequest } from '@/lib/assistant-request'
import { createClient } from '@/lib/supabase-client'

function makeMessage(role: ChatRole, content: string): ChatMessage {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    content,
    createdAt: new Date().toISOString(),
  }
}

function makeChat(title = 'assistant.newChatTitle'): ChatSession {
  const now = new Date().toISOString()
  return {
    id: `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title,
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
}

export function AssistantLauncher() {
  const { t } = useI18n()
  return (
    <Button size="icon" type="button" className="h-11 w-11 shrink-0 rounded-lg xl:h-10 xl:w-10 [&_svg]:size-5"
      aria-haspopup="dialog" aria-label={t('assistant.button')} title={t('assistant.button')}
      onClick={event => window.dispatchEvent(new CustomEvent('leonety:open-assistant', { detail: event.currentTarget }))}>
      <LifeBuoy aria-hidden="true" />
    </Button>
  )
}

export function AiAssistantWidget() {
  const pathname = usePathname()
  const { currentCompany } = useCompany()
  const { locale, t } = useI18n()
  const [supabase] = useState(() => createClient())
  const [authenticatedUserId, setAuthenticatedUserId] = useState('')
  const [loadedStorageKey, setLoadedStorageKey] = useState('')
  const [open, setOpen] = useState(false)
  const [chats, setChats] = useState<ChatSession[]>([])
  const [activeChatId, setActiveChatId] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const input = drafts[activeChatId] ?? ''
  const setInput = (text: string) => setDrafts(current => ({ ...current, [activeChatId]: text }))
  const conversation = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [loading, setLoading] = useState(false)
  const [failedRequest, setFailedRequest] = useState<{ chatId: string; text: string; retryable: boolean; errorKey: string } | null>(null)
  const [renamingChatId, setRenamingChatId] = useState('')
  const [renameValue, setRenameValue] = useState('')
  const activeRequestRef = useRef<{ chatId: string; storageKey: string; controller: AbortController; timedOut: boolean } | null>(null)
  const storageKey = useMemo(
    () => buildAssistantChatStorageKey(authenticatedUserId, currentCompany?.id ?? null),
    [authenticatedUserId, currentCompany?.id]
  )
  const currentStorageKeyRef = useRef<string | null>(storageKey)
  currentStorageKeyRef.current = storageKey
  const scopeLoaded = Boolean(storageKey && loadedStorageKey === storageKey)
  const visibleChats = scopeLoaded ? chats : []
  const activeChat = scopeLoaded ? chats.find((chat) => chat.id === activeChatId) ?? chats[0] ?? null : null
  const messages = activeChat?.messages ?? []
  const chatReady = Boolean(scopeLoaded && activeChat)
  useBodyScrollLock(open)
  const dialog = useRef<HTMLElement>(null)
  const launcher = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const show = (event: Event) => {
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return
      launcher.current = (event as CustomEvent<HTMLElement>).detail
      setOpen(true)
    }
    window.addEventListener('leonety:open-assistant', show)
    return () => window.removeEventListener('leonety:open-assistant', show)
  }, [])

  useEffect(() => {
    if (!open) return
    dialog.current?.querySelector('button')?.focus()
    return () => launcher.current?.focus()
  }, [open])

  useEffect(() => {
    setDrafts({})
    setFailedRequest(null)
    setHistoryOpen(false)
  }, [storageKey])

  useEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    const fit = () => {
      if (!viewport || !dialog.current) return
      dialog.current.style.setProperty('--chat-height', viewport.height + 'px')
      dialog.current.style.setProperty('--chat-top', viewport.offsetTop + 'px')
    }
    fit()
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
    }
  }, [open])

  useEffect(() => {
    const node = conversation.current
    if (open && !historyOpen && node) node.scrollTop = node.scrollHeight
    if (open && !historyOpen && !loading && document.activeElement === document.body) {
      dialog.current?.querySelector('textarea')?.focus({ preventScroll: true })
    }
  }, [open, historyOpen, activeChat, loading, failedRequest])

  const suggestedQuestions = useMemo(() => [
    t('assistant.suggestion.expense'),
    t('assistant.suggestion.invoice'),
    t('assistant.suggestion.stock'),
    t('assistant.suggestion.woocommerce'),
  ], [t])

  useEffect(() => {
    let active = true
    if (open) {
      void supabase.auth.getUser().then(({ data }) => {
        if (active) setAuthenticatedUserId(data.user?.id ?? '')
      })
    }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setAuthenticatedUserId(session?.user.id ?? '')
    })

    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [open, supabase])

  useEffect(() => {
    if (!open || scopeLoaded) return

    if (!storageKey) {
      activeRequestRef.current?.controller.abort()
      activeRequestRef.current = null
      setChats([])
      setActiveChatId('')
      setLoadedStorageKey('')
      setFailedRequest(null)
      setLoading(false)
      return
    }
    if (activeRequestRef.current && activeRequestRef.current.storageKey !== storageKey) {
      activeRequestRef.current.controller.abort()
      activeRequestRef.current = null
      setLoading(false)
      setFailedRequest(null)
    }
    try {
      const parsed = readScopedAssistantChatCache(window.localStorage, storageKey)
      if (parsed.length > 0) {
        setChats(parsed)
        setActiveChatId(parsed[0].id)
        setLoadedStorageKey(storageKey)
        return
      }
    } catch {
      // Ignore invalid local chat cache.
    }
    const firstChat = makeChat()
    setChats([firstChat])
    setActiveChatId(firstChat.id)
    setLoadedStorageKey(storageKey)
  }, [open, scopeLoaded, storageKey])

  useEffect(() => {
    if (!storageKey || loadedStorageKey !== storageKey || chats.length === 0) return
    try {
      window.localStorage.setItem(storageKey, serializeAssistantChatCache(chats))
    } catch {
      // Keep the active chat usable when browser storage is unavailable or full.
    }
  }, [chats, loadedStorageKey, open, storageKey])

  const updateChatMessages = (chatId: string, nextMessages: ChatMessage[]) => {
    const now = new Date().toISOString()
    setChats((current) => current.map((chat) => {
      if (chat.id !== chatId) return chat
      const firstUserMessage = nextMessages.find((message) => message.role === 'user')?.content.trim()
      return {
        ...chat,
        title: chat.title === 'assistant.newChatTitle' && firstUserMessage ? firstUserMessage.slice(0, 48) : chat.title,
        messages: nextMessages,
        updatedAt: now,
      }
    }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)))
  }

  const createNewChat = () => {
    activeRequestRef.current?.controller.abort()
    activeRequestRef.current = null
    const nextChat = makeChat()
    setChats((current) => [nextChat, ...current].slice(0, 20))
    setActiveChatId(nextChat.id)
    setFailedRequest(null)
    setLoading(false)
    setHistoryOpen(false)
    toggle.current?.focus()
  }

  const deleteChat = (chatId: string) => {
    if (activeRequestRef.current?.chatId === chatId) {
      activeRequestRef.current.controller.abort()
      activeRequestRef.current = null
      setLoading(false)
    }
    setFailedRequest((current) => current?.chatId === chatId ? null : current)
    setChats((current) => {
      const next = current.filter((chat) => chat.id !== chatId)
      if (activeChatId === chatId) {
        const replacement = next[0] ?? makeChat()
        setActiveChatId(replacement.id)
        return next.length > 0 ? next : [replacement]
      }
      return next.length > 0 ? next : [makeChat()]
    })
  }

  const saveChatTitle = () => {
    const title = renameValue.trim()
    if (!renamingChatId || !title) {
      setRenamingChatId('')
      return
    }
    setChats((current) => current.map((chat) => chat.id === renamingChatId ? { ...chat, title, updatedAt: new Date().toISOString() } : chat))
    setRenamingChatId('')
    setRenameValue('')
  }

  const askAssistant = async (text: string, retryExistingMessage = false) => {
    const trimmed = text.trim()
    if (!trimmed || loading || !chatReady || !activeChat) return

    const requestChatId = activeChat.id

    const reuseLastMessage = retryExistingMessage && isRetryingLastUserMessage(messages, trimmed)
    const nextMessages = reuseLastMessage
      ? messages.slice(-ASSISTANT_MAX_CONTEXT_MESSAGES)
      : [...messages, makeMessage('user', trimmed)].slice(-ASSISTANT_MAX_CONTEXT_MESSAGES)
    if (!reuseLastMessage) updateChatMessages(requestChatId, nextMessages)
    if (text === input) setInput('')
    setFailedRequest(null)
    setLoading(true)
    const requestState = { chatId: requestChatId, storageKey: storageKey!, controller: new AbortController(), timedOut: false }
    activeRequestRef.current = requestState
    const requestTimeout = window.setTimeout(() => {
      requestState.timedOut = true
      requestState.controller.abort()
    }, 30_000)

    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: requestState.controller.signal,
        body: JSON.stringify({
          locale,
          pathname,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          companyId: currentCompany?.id ?? null,
          messages: normalizeAssistantMessagesForRequest(nextMessages),
        }),
      })
      const payload = await response.json().catch(() => ({})) as { answer?: string; error?: string }

      if (!isAssistantRequestInCurrentScope(requestState.storageKey, currentStorageKeyRef.current, activeRequestRef.current === requestState)) return

      if (!response.ok || !payload.answer?.trim()) {
        const errorKey = getAssistantErrorKey(response.status, payload.error)
        const retryable = ['timeout', 'incompleteResponse', 'invalidResponse', 'dataUnavailable', 'unavailable', 'internal']
          .some(reason => errorKey === 'assistant.error.' + reason)
        setFailedRequest({ chatId: requestChatId, text: trimmed, errorKey, retryable })
        return
      }

      updateChatMessages(
        requestChatId,
        [...nextMessages, makeMessage('assistant', payload.answer.trim())].slice(-ASSISTANT_MAX_CONTEXT_MESSAGES)
      )
    } catch (requestError) {
      if (!isAssistantRequestInCurrentScope(requestState.storageKey, currentStorageKeyRef.current, activeRequestRef.current === requestState)) return
      if (requestError instanceof Error && requestError.name === 'AbortError') {
        if (requestState.timedOut) {
          setFailedRequest({ chatId: requestChatId, text: trimmed, retryable: true, errorKey: 'assistant.error.timeout' })
        }
        return
      }
      setFailedRequest({ chatId: requestChatId, text: trimmed, retryable: true, errorKey: 'assistant.error.generic' })
    } finally {
      window.clearTimeout(requestTimeout)
      if (activeRequestRef.current === requestState) {
        activeRequestRef.current = null
        setLoading(false)
      }
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void askAssistant(input)
  }

  const retry = () => {
    if (!failedRequest?.retryable || failedRequest.chatId !== activeChatId) return
    void askAssistant(failedRequest.text, true)
  }

  const clearActiveChat = () => {
    if (!activeChatId || !chatReady) return
    if (activeRequestRef.current?.chatId === activeChatId) {
      activeRequestRef.current.controller.abort()
      activeRequestRef.current = null
      setLoading(false)
    }
    updateChatMessages(activeChatId, [])
    setFailedRequest((current) => current?.chatId === activeChatId ? null : current)
  }

  useEffect(() => () => {
    activeRequestRef.current?.controller.abort()
  }, [storageKey])

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-[80] bg-slate-950/10 print:hidden" onClick={event => { if (event.target === event.currentTarget) setOpen(false) }}>
        <section
          ref={dialog}
          onKeyDown={event => {
            if (event.key === 'Escape' && !renamingChatId) {
              if (historyOpen) {
                setHistoryOpen(false)
                toggle.current?.focus()
              } else setOpen(false)
            }
            if (event.key === 'Tab') trapFocusWithin(event.currentTarget, event)
          }}
          role="dialog"
          aria-modal="true"
          aria-label={t('assistant.title')}
          className="absolute right-0 top-[var(--chat-top,0px)] flex h-[var(--chat-height,100dvh)] w-full min-h-0 flex-col overflow-hidden bg-white pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] shadow-xl md:right-[max(1rem,env(safe-area-inset-right))] md:max-w-[28rem] md:border-x"
        >
          <header className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <button type="button" ref={toggle} aria-expanded={historyOpen} aria-controls="assistant-history"
              aria-label={t('assistant.recentChats')} title={t('assistant.recentChats')}
              className="rounded-md p-2.5 hover:bg-slate-100 aria-expanded:bg-blue-50 aria-expanded:text-blue-700"
              onClick={() => setHistoryOpen(value => !value)}>
              <History size={18} />
            </button>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-semibold text-slate-950">
                <Bot className="h-4 w-4 text-blue-600" />
                {t('assistant.title')}
              </p>
            </div>
            <Button type="button" variant="outline" size="icon" aria-label={t('assistant.newChat')} title={t('assistant.newChat')} onClick={createNewChat} disabled={!chatReady || loading}>
              <Plus />
            </Button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              aria-label={t('common.cancel')}
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <aside id="assistant-history" hidden={!historyOpen} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50 p-3">
              <div className="space-y-2">
                <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('assistant.recentChats')}</p>
                {visibleChats.map((chat) => (
                  <div key={chat.id} className={`rounded-lg border p-2 ${chat.id === activeChatId ? 'border-blue-200 bg-white' : 'border-transparent hover:bg-white'}`}>
                    {renamingChatId === chat.id ? (
                      <input
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onBlur={saveChatTitle}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') saveChatTitle()
                          if (event.key === 'Escape') setRenamingChatId('')
                        }}
                        className="w-full rounded border px-2 py-1 text-sm"
                        autoFocus
                      />
                    ) : (
                      <button type="button" onClick={() => { setActiveChatId(chat.id); setHistoryOpen(false); toggle.current?.focus() }} disabled={loading} className="block w-full truncate text-left text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-60">
                        {chat.title === 'assistant.newChatTitle' ? t('assistant.newChatTitle') : chat.title}
                      </button>
                    )}
                    <div className="mt-1 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingChatId(chat.id)
                          setRenameValue(chat.title === 'assistant.newChatTitle' ? '' : chat.title)
                        }}
                        disabled={loading}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={t('assistant.renameChat')}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteChat(chat.id)}
                        disabled={loading}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={t('assistant.deleteChat')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            <div className={historyOpen ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
              <div ref={conversation} role="log" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
                {messages.length === 0 && (
                  <div className="space-y-3">
                    <p className="rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">{t('assistant.empty')}</p>
                    <div className="grid gap-2">
                      {suggestedQuestions.map((question) => (
                        <button
                          key={question}
                          type="button"
                          onClick={() => void askAssistant(question)}
                          className="rounded-lg border border-slate-200 px-3 py-2 text-left text-sm text-slate-700 hover:border-blue-300 hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          {question}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`rounded-lg px-3 py-2 text-sm leading-6 ${
                      message.role === 'user'
                        ? 'ml-8 bg-blue-600 text-white'
                        : 'mr-8 bg-slate-100 text-slate-800'
                    }`}
                  >
                    {message.content}
                  </div>
                ))}
                {loading && (
                  <div className="mr-8 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
                    {t('assistant.thinking')}
                  </div>
                )}
                {failedRequest?.chatId === activeChatId && (
                  <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                    <p>{t(failedRequest.errorKey)}</p>
                    {failedRequest.retryable && <Button type="button" variant="outline" size="sm" onClick={retry} disabled={loading}>
                      <RefreshCcw className="h-4 w-4" />
                      {t('assistant.retry')}
                    </Button>}
                  </div>
                )}
              </div>

              <form onSubmit={handleSubmit} className="max-h-[55%] shrink-0 overflow-y-auto border-t border-slate-200 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                <label className="sr-only" htmlFor="leonety-assistant-input">{t('assistant.inputLabel')}</label>
                <div className="flex items-end gap-2">
                  <textarea
                    id="leonety-assistant-input"
                    value={input}
                    onChange={(event) => setInput(event.target.value.slice(0, 1200))}
                    rows={2}
                    className="min-h-11 min-w-0 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-base leading-5 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:text-sm"
                    placeholder={t('assistant.placeholder')}
                    disabled={loading || !chatReady}
                  />
                  <Button type="submit" size="icon" disabled={loading || !chatReady || !input.trim()} aria-label={t('assistant.send')}>
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">{t('assistant.privacy')}</p>
                  <button
                    type="button"
                    onClick={clearActiveChat}
                    disabled={!chatReady}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('assistant.clear')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
        </div>
      )}

    </>
  )
}
