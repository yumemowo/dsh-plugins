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
    Modal: ({ open, title, description, children, footer }: Record<string, unknown>) => open === false ? null : h('div', { 'data-wg-test-modal': '', role: 'dialog' },
      h('div', { 'data-wg-test-modal-title': '' }, title as React.ReactNode),
      description === undefined ? null : h('div', { 'data-wg-test-modal-description': '' }, description as React.ReactNode),
      children as React.ReactNode,
      h('div', { 'data-wg-test-modal-footer': '' }, footer as React.ReactNode)),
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

function dialog(): HTMLElement {
  const found = document.body.querySelector<HTMLElement>('[data-wg-test-modal]')
  if (found === null) throw new Error('no dialog is open')
  return found
}

function confirmDialog(): void {
  const buttons = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[data-wg-test-modal-footer] button'))
  buttons[buttons.length - 1]?.click()
}

function dialogBox(): HTMLInputElement {
  const box = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')
  if (box === null) throw new Error('the delete dialog has no archive checkbox')
  return box
}

function dialogDescription(): string | null | undefined {
  return dialog().querySelector('[data-wg-test-modal-description]')?.textContent
}

describe('group archive and delete-with-archive', () => {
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

  it('does not delete the group when archiving is refused by active sessions', async () => {
    const deleted: string[] = []
    const container = await mount({
      archiveGroupSessions: async () => ({ kind: 'active', count: 1 }),
      deleteGroup: async (_w: string, groupId: string) => { deleted.push(groupId); return snapshot() },
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    const box = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (box === null) throw new Error('the delete dialog has no archive checkbox')
    await act(async () => { box.click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve() })
    expect(deleted).toEqual([])
    expect(document.body.querySelector('[data-wg-toast]')?.textContent).toContain('正在执行任务')
  })

  it('archives group sessions before deleting the group when the checkbox is ticked', async () => {
    const order: string[] = []
    const container = await mount({
      archiveGroupSessions: async (ids: readonly string[]) => { order.push('archive:' + ids.join(',')); return { kind: 'archived', count: ids.length } },
      deleteGroup: async (_w: string, groupId: string) => { order.push('delete:' + groupId); return snapshot() },
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    const box = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (box === null) throw new Error('the delete dialog has no archive checkbox')
    await act(async () => { box.click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(order).toEqual(['archive:a,b', 'delete:g1'])
  })

  it('hides the group and its sessions as soon as the delete is confirmed', async () => {
    let finishArchive: () => void = () => {}
    let hiddenWhileDeleting = false
    const container = await mount({
      archiveGroupSessions: (ids: readonly string[]) =>
        new Promise((resolve) => {
          finishArchive = () => resolve({ kind: 'archived', count: ids.length })
        }),
      deleteGroup: async () => {
        hiddenWhileDeleting =
          container.querySelector('.groupHead') === null &&
          !container.textContent?.includes('会话 a') &&
          !container.textContent?.includes('会话 b')
        return snapshot()
      },
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { dialogBox().click() })
    await act(async () => { confirmDialog() })
    expect(container.querySelector('.groupHead')).toBeNull()
    expect(container.textContent).not.toContain('会话 a')
    await act(async () => { finishArchive(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(hiddenWhileDeleting).toBe(true)
    expect(container.querySelector('.groupHead')).toBeNull()
  })

  it('restores the group when archiving is refused while the delete is pending', async () => {
    let finishArchive: (outcome: { kind: 'active'; count: number }) => void = () => {}
    const container = await mount({
      archiveGroupSessions: () => new Promise((resolve) => { finishArchive = resolve }),
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { dialogBox().click() })
    await act(async () => { confirmDialog() })
    expect(container.querySelector('.groupHead')).toBeNull()
    await act(async () => {
      finishArchive({ kind: 'active', count: 1 })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(container.querySelector('.groupHead')).not.toBeNull()
    expect(container.textContent).toContain('会话 a')
  })

  it('rewords the group delete description according to the checkbox', async () => {
    const container = await mount()
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogDescription()).toBe('删除分组“分组一”？组内会话会移出分组，会话本身不受影响。')
    await act(async () => { dialogBox().click() })
    expect(dialogDescription()).toBe(
      '删除分组“分组一”？删除前会先归档组内全部会话。',
    )
  })

  it('disables the archive checkbox when the user cannot archive the group sessions', async () => {
    const container = await mount({
      useSessionAccess: ((sessionId: string, action: string) =>
        sessionId !== 'b' || action !== 'workspace/archiveSession') as never,
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogBox().disabled).toBe(true)
    await act(async () => { dialogBox().click() })
    expect(dialogBox().checked).toBe(false)
  })

  it('disables the archive checkbox when the group has no archivable sessions', async () => {
    const container = await mount({
      useWorkspaces: ((select: (s: unknown) => unknown) => select(workspaces(['a', 'b']))) as never,
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogBox().disabled).toBe(true)
  })

  it('deletes the group without archiving when the checkbox is left unticked', async () => {
    const order: string[] = []
    const container = await mount({
      archiveGroupSessions: async () => { order.push('archive'); return { kind: 'archived', count: 0 } },
      deleteGroup: async (_w: string, groupId: string) => { order.push('delete:' + groupId); return snapshot() },
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve() })
    expect(order).toEqual(['delete:g1'])
  })

  it('archives before deleting when the session access hook uses React state', async () => {
    const order: string[] = []
    const hook = (): boolean => React.useSyncExternalStore(
      () => () => {},
      () => true,
      () => true,
    )
    const container = await mount({
      useSessionAccess: hook as never,
      archiveGroupSessions: async (ids: readonly string[]) => { order.push('archive:' + ids.join(',')); return { kind: 'archived', count: ids.length } },
      deleteGroup: async (_w: string, groupId: string) => { order.push('delete:' + groupId); return snapshot() },
    })
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { dialogBox().click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(order).toEqual(['archive:a,b', 'delete:g1'])
  })

  it('asks the session access hook for every session even after one denies', async () => {
    const asked: string[] = []
    const container = await mount({
      useSessionAccess: ((sessionId: string) => {
        asked.push(sessionId)
        return false
      }) as never,
    })
    const askedBefore = asked.length
    const head = await openGroupMenu(container)
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    const duringOpen = asked.slice(askedBefore)
    expect(duringOpen).toContain('a')
    expect(duringOpen).toContain('b')
  })
})

describe('workspace delete with archive checkbox', () => {
  it('archives the workspace sessions before deleting the workspace', async () => {
    const order: string[] = []
    const container = await mount({
      archiveWorkspaceSessions: async (workspaceId: string) => { order.push('archive:' + workspaceId); return { kind: 'archived', count: 2 } },
      deleteWorkspace: async (workspaceId: string) => { order.push('delete:' + workspaceId) },
    })
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    const box = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (box === null) throw new Error('the delete dialog has no archive checkbox')
    await act(async () => { box.click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(order).toEqual(['archive:w1', 'delete:w1'])
  })

  it('hides the workspace and its sessions as soon as the delete is confirmed', async () => {
    let finishArchive: () => void = () => {}
    let hiddenWhileDeleting = false
    const container = await mount({
      archiveWorkspaceSessions: () =>
        new Promise((resolve) => {
          finishArchive = () => resolve({ kind: 'archived', count: 2 })
        }),
      deleteWorkspace: async () => {
        hiddenWhileDeleting =
          container.querySelector('.workspaceHead') === null &&
          !container.textContent?.includes('会话 a') &&
          !container.textContent?.includes('会话 b')
      },
    })
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { dialogBox().click() })
    await act(async () => { confirmDialog() })
    expect(container.querySelector('.workspaceHead')).toBeNull()
    expect(container.textContent).not.toContain('会话 a')
    await act(async () => { finishArchive(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(hiddenWhileDeleting).toBe(true)
  })

  it('rewords the workspace delete description according to the checkbox', async () => {
    const container = await mount()
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogDescription()).toBe(
      '将把“W1”从工作区列表中移除。文件夹与会话记录会保留，其会话将显示在“未分组”下。',
    )
    await act(async () => { dialogBox().click() })
    expect(dialogDescription()).toBe(
      '删除工作区“W1”？删除前会先归档该工作区的全部会话。',
    )
  })

  it('disables the archive checkbox when the user cannot archive the workspace sessions', async () => {
    const container = await mount({
      useWorkspaceAccess: ((_workspaceId: string, action: string) =>
        action !== 'workspace/archiveAllSessions') as never,
    })
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogBox().disabled).toBe(true)
  })

  it('disables the archive checkbox when the workspace has no archivable sessions', async () => {
    const container = await mount({
      useWorkspaces: ((select: (s: unknown) => unknown) => select(workspaces(['a', 'b']))) as never,
    })
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    expect(dialogBox().disabled).toBe(true)
  })

  it('archives before deleting when the workspace access hook uses React state', async () => {
    const order: string[] = []
    const hook = (): boolean => React.useSyncExternalStore(
      () => () => {},
      () => true,
      () => true,
    )
    const container = await mount({
      useWorkspaceAccess: hook as never,
      archiveWorkspaceSessions: async (workspaceId: string) => { order.push('archive:' + workspaceId); return { kind: 'archived', count: 2 } },
      deleteWorkspace: async (workspaceId: string) => { order.push('delete:' + workspaceId) },
    })
    const head = container.querySelector<HTMLElement>('.workspaceHead')
    if (head === null) throw new Error('no workspace head')
    const button = head.querySelector<HTMLButtonElement>('.rowAction')
    if (button === null) throw new Error('workspace head has no action button')
    await act(async () => button.click())
    const del = head.querySelector<HTMLButtonElement>('[data-wg-test-item="delete"]')
    if (del === null) throw new Error('no delete item')
    await act(async () => { del.click() })
    await act(async () => { dialogBox().click() })
    await act(async () => { confirmDialog(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(order).toEqual(['archive:w1', 'delete:w1'])
  })
})
