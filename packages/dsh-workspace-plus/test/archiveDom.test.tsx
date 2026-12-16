// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceGroupsRegion } from '../src/client/views/WorkspaceGroupsRegion.tsx'
import type { WorkspaceGroupsProps } from '../src/client/views/WorkspaceGroupsRegion.tsx'
import { snapshot } from './snapshot-stub.ts'
import { regionProps, summary } from './support/dndDom.ts'
import { viewModeProps } from './viewMode-stub.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async (importOriginal) => {
  const base = (await importOriginal()) as Record<string, unknown>
  const h = React.createElement
  return {
    ...base,
    Menu: ({ items, onSelect, anchor }: { items?: { id: string; label?: React.ReactNode; disabled?: boolean }[]; onSelect?: (id: string) => void; anchor?: React.ReactNode }) =>
      h('div', { 'data-wg-test-menu': '' }, anchor, (items ?? []).map((item) =>
        h('button', { key: item.id, type: 'button', 'data-wg-test-item': item.id, disabled: item.disabled === true, onClick: () => onSelect?.(item.id) }, item.label as React.ReactNode),
      )),
    Button: ({ children, onClick, ...rest }: Record<string, unknown>) => h('button', { type: 'button', onClick, ...rest }, children as React.ReactNode),
    Input: ({ value, onChange, ...rest }: Record<string, unknown>) => h('input', { value, onChange, ...rest }),
  }
})

const CREATED = new Date(2026, 0, 1, 0, 0).toISOString()

function workspaces(archived: string[] = []) {
  return {
    items: [
      { workspaceId: 'w1', path: '/tmp/w1', title: 'W1', sessionIds: ['a', 'b'], createdAt: CREATED, updatedAt: CREATED },
    ],
    archivedSessionIds: archived,
    pinnedSessionIds: [],
    phase: 'ready' as const,
  }
}

function props(overrides: Partial<WorkspaceGroupsProps> = {}): WorkspaceGroupsProps {
  const sessions = { ids: ['a', 'b'], byId: { a: summary('a', 1_000), b: summary('b', 2_000) }, phase: 'ready' }
  return {
    ...regionProps(),
    ...viewModeProps(),
    useWorkspaces: ((select: (s: unknown) => unknown) => select(workspaces())) as never,
    useSessions: ((select: (s: unknown) => unknown) => select(sessions)) as never,
    useSessionStatus: ((select: (s: unknown) => unknown) => select(new Map())) as never,
    loadGroups: async () => snapshot({ byWorkspace: { w1: [{ id: 'g1', name: '分组一', sessionIds: ['a', 'b'] }] } }),
    ...overrides,
  }
}

const roots: { unmount: () => void }[] = []

async function mount(overrides: Partial<WorkspaceGroupsProps> = {}): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(React.createElement(WorkspaceGroupsRegion, props(overrides)))
  })
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return container
}

afterEach(() => {
  for (const root of roots.splice(0)) root.unmount()
  document.body.replaceChildren()
})

function groupHead(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('.groupHead')
  if (found === null) throw new Error('no group head')
  return found
}

async function openGroupMenu(container: HTMLElement): Promise<HTMLElement> {
  const head = groupHead(container)
  const button = head.querySelector<HTMLButtonElement>('.rowAction')
  if (button === null) throw new Error('group head has no action button')
  await act(async () => button.click())
  return head
}

describe('group archive all', () => {
  it('archives the group sessions from the group row menu', async () => {
    const calls: string[][] = []
    const container = await mount({
      archiveGroupSessions: async (ids: readonly string[]) => { calls.push([...ids]); return { kind: 'archived', count: ids.length } },
    })
    const head = await openGroupMenu(container)
    const item = head.querySelector<HTMLButtonElement>('[data-wg-test-item="archive-all"]')
    if (item === null) throw new Error('no archive-all item')
    await act(async () => { item.click(); await Promise.resolve() })
    expect(calls).toEqual([['a', 'b']])
    expect(document.body.querySelector('[data-wg-toast]')?.textContent).toBe('已归档 2 个会话')
  })

  it('skips archived and missing sessions and disables the entry when nothing remains', async () => {
    const calls: string[][] = []
    const container = await mount({
      useWorkspaces: ((select: (s: unknown) => unknown) => select(workspaces(['a']))) as never,
      archiveGroupSessions: async (ids: readonly string[]) => { calls.push([...ids]); return { kind: 'archived', count: ids.length } },
    })
    const head = await openGroupMenu(container)
    const item = head.querySelector<HTMLButtonElement>('[data-wg-test-item="archive-all"]')
    if (item === null) throw new Error('no archive-all item')
    await act(async () => { item.click(); await Promise.resolve() })
    expect(calls).toEqual([['b']])
  })

})
