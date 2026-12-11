'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useCompany } from '@/contexts/company-context'
import { builtInAddonRegistry, resolveOperationalAddonIds } from '@/lib/addons/registry'
import type { BuiltInAddonId, BuiltInAddonLifecycle } from '@/lib/addons/registry'

type Activation = {
  addonId: BuiltInAddonId
  enabled: boolean
  available: boolean
  canEnable: boolean
  canOpen: boolean
  canManage: boolean
  lifecycle: BuiltInAddonLifecycle
  operational: boolean
}

type OperationalChoice = {
  workspaceId: string
  workspaceName: string
  addonId: string
  selected: boolean
}

type Snapshot = {
  workspaceId: string | null
  activations: Activation[]
  enabledAddonIds: string[]
  availableAddonIds: string[]
  loading: boolean
  error: boolean
  saveError: boolean
  activationLimitReached: boolean
  activationUsage: { limit: number | null; used: number; remaining: number | null } | null
  operationalSelectionRequired: boolean
  selectedActivationKeys: string[]
  operationalChoices: OperationalChoice[]
}

interface WorkspaceAddonContextValue extends Snapshot {
  refresh: () => Promise<void>
  setEnabled: (addonId: string, enabled: boolean) => Promise<void>
  setOperationalSelection: (selected: Array<{ workspaceId: string; addonId: string }>) => Promise<void>
}

const WorkspaceAddonContext = createContext<WorkspaceAddonContextValue | null>(null)

function emptySnapshot(workspaceId: string | null, loading: boolean): Snapshot {
  return { workspaceId, activations: [], enabledAddonIds: [], availableAddonIds: [], loading, error: false, saveError: false, activationLimitReached: false, activationUsage: null, operationalSelectionRequired: false, selectedActivationKeys: [], operationalChoices: [] }
}

export function WorkspaceAddonProvider({ children }: { children: React.ReactNode }) {
  const { currentCompanyId } = useCompany()
  const workspaceIdRef = useRef(currentCompanyId)
  workspaceIdRef.current = currentCompanyId
  const requestVersion = useRef(0)
  const [snapshot, setSnapshot] = useState<Snapshot>(() => emptySnapshot(null, true))
  const [reloadVersion, setReloadVersion] = useState(0)

  const refresh = useCallback(async () => {
    setReloadVersion((value) => value + 1)
  }, [])

  useEffect(() => {
    const version = ++requestVersion.current
    const workspaceId = currentCompanyId
    if (!workspaceId) {
      setSnapshot(emptySnapshot(null, false))
      return
    }

    const controller = new AbortController()
    setSnapshot((current) => current.workspaceId === workspaceId
      ? { ...current, loading: true, error: false, saveError: false, activationLimitReached: false }
      : emptySnapshot(workspaceId, true))
    void fetch(`/api/addons?workspaceId=${encodeURIComponent(workspaceId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const result = await response.json().catch(() => null)
      const usage = result?.activationUsage
      const selection = result?.operationalSelection
      if (!response.ok || result?.workspaceId !== workspaceId || !Array.isArray(result.activations)
        || !usage || !(usage.limit === null || (Number.isInteger(usage.limit) && usage.limit >= 0))
        || !Number.isInteger(usage.used) || usage.used < 0
        || !(usage.remaining === null || (Number.isInteger(usage.remaining) && usage.remaining >= 0))
        || !selection || typeof selection.required !== 'boolean'
        || !Array.isArray(selection.selectedKeys) || !Array.isArray(selection.choices)) {
        throw new Error('addon_status_unavailable')
      }
      if (requestVersion.current !== version || workspaceIdRef.current !== workspaceId) return
      const activations = builtInAddonRegistry.flatMap((addon) => {
        const row = result.activations.find((entry: Activation) => entry.addonId === addon.id)
        return row ? [row as Activation] : []
      })
      const enabledAddonIds = Array.isArray(result.enabledAddonIds)
        ? result.enabledAddonIds.filter((id: unknown): id is string => typeof id === 'string' && builtInAddonRegistry.some((addon) => addon.id === id))
        : []
      const availableAddonIds = activations.filter((activation) => activation.available).map((activation) => activation.addonId)
      const operationalChoices = selection.choices.filter((choice: OperationalChoice) =>
        typeof choice.workspaceId === 'string' && typeof choice.workspaceName === 'string'
        && typeof choice.addonId === 'string' && typeof choice.selected === 'boolean'
      ) as OperationalChoice[]
      setSnapshot({
        workspaceId, activations, enabledAddonIds, availableAddonIds, loading: false, error: false,
        saveError: false, activationLimitReached: false, activationUsage: usage,
        operationalSelectionRequired: selection.required,
        selectedActivationKeys: selection.selectedKeys.filter((key: unknown): key is string => typeof key === 'string'),
        operationalChoices,
      })
    }).catch(() => {
      if (controller.signal.aborted || requestVersion.current !== version || workspaceIdRef.current !== workspaceId) return
      setSnapshot({ ...emptySnapshot(workspaceId, false), error: true })
    })

    return () => controller.abort()
  }, [currentCompanyId, reloadVersion])

  const setEnabled = useCallback(async (addonId: string, enabled: boolean) => {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId) throw new Error('workspace_required')
    let activationLimitReached = false
    try {
      const response = await fetch('/api/addons', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, addonId, enabled }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.activation?.addonId !== addonId || result.activation.enabled !== enabled) {
        activationLimitReached = result?.error === 'addon_activation_limit_reached'
        throw new Error(typeof result?.error === 'string' ? result.error : 'addon_activation_failed')
      }
      if (workspaceIdRef.current !== workspaceId) return
      setSnapshot((current) => {
        if (current.workspaceId !== workspaceId) return current
        const activations = current.activations.map((activation) => activation.addonId === addonId
          ? { ...activation, enabled, canOpen: enabled && activation.available && activation.canEnable && activation.operational }
          : activation)
        const enabledAddonIds = resolveOperationalAddonIds(activations)
        return { ...current, activations, enabledAddonIds, saveError: false, activationLimitReached: false }
      })
      void refresh()
    } catch (error) {
      if (workspaceIdRef.current === workspaceId) {
        setSnapshot((current) => current.workspaceId === workspaceId
          ? { ...current, saveError: !activationLimitReached, activationLimitReached }
          : current)
      }
      throw error
    }
  }, [refresh])

  const setOperationalSelection = useCallback(async (selected: Array<{ workspaceId: string; addonId: string }>) => {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId) throw new Error('workspace_required')
    const response = await fetch('/api/addons/operational-selection', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selected }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !Array.isArray(result?.selected)) {
      await refresh()
      throw new Error(result?.error ?? 'addon_selection_unavailable')
    }
    if (workspaceIdRef.current !== workspaceId) return
    await refresh()
  }, [refresh])

  const currentSnapshot = snapshot.workspaceId === currentCompanyId
    ? snapshot
    : emptySnapshot(currentCompanyId, Boolean(currentCompanyId))
  const value = useMemo(() => ({ ...currentSnapshot, refresh, setEnabled, setOperationalSelection }), [currentSnapshot, refresh, setEnabled, setOperationalSelection])

  return <WorkspaceAddonContext.Provider value={value}>{children}</WorkspaceAddonContext.Provider>
}

export function useWorkspaceAddons() {
  const context = useContext(WorkspaceAddonContext)
  if (!context) throw new Error('useWorkspaceAddons must be used within WorkspaceAddonProvider')
  return context
}
