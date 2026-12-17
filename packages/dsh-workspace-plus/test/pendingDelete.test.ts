import { describe, expect, it } from 'vitest'
import {
  hidePendingGroups,
  pendingHiddenSessionIds,
  pendingHiddenWorkspaceIds,
  withHiddenSessionIds,
} from '../src/client/data/pendingDelete.ts'
import { snapshot } from './snapshot-stub.ts'

const GROUP_DELETE = {
  key: 1,
  kind: 'group',
  workspaceId: 'ws-1',
  groupId: 'group-a',
  sessionIds: ['session-1', 'session-2'],
} as const

const WORKSPACE_DELETE = {
  key: 2,
  kind: 'workspace',
  workspaceId: 'ws-2',
  sessionIds: ['session-3'],
} as const

describe('pending deletes', () => {
  it('collects the sessions hidden by every pending delete', () => {
    const hidden = pendingHiddenSessionIds([GROUP_DELETE, WORKSPACE_DELETE])

    expect([...hidden]).toEqual(['session-1', 'session-2', 'session-3'])
  })

  it('collects only workspaces from workspace deletes', () => {
    const hidden = pendingHiddenWorkspaceIds([GROUP_DELETE, WORKSPACE_DELETE])

    expect([...hidden]).toEqual(['ws-2'])
  })

  it('removes the pending group from its workspace without touching other groups', () => {
    const base = snapshot({
      byWorkspace: {
        'ws-1': [
          { id: 'group-a', name: 'A', sessionIds: ['session-1'] },
          { id: 'group-b', name: 'B', sessionIds: ['session-2'] },
        ],
      },
    })

    const hidden = hidePendingGroups(base, [GROUP_DELETE])

    expect(hidden.byWorkspace['ws-1']?.map((group) => group.id)).toEqual(['group-b'])
    expect(base.byWorkspace['ws-1']).toHaveLength(2)
  })

  it('returns the same snapshot when no pending delete touches its groups', () => {
    const base = snapshot({ byWorkspace: { 'ws-1': [{ id: 'group-b', name: 'B', sessionIds: [] }] } })

    expect(hidePendingGroups(base, [GROUP_DELETE])).toBe(base)
  })

  it('merges pending sessions into the archive list without duplicates', () => {
    const merged = withHiddenSessionIds(['session-1'], new Set(['session-1', 'session-2']))

    expect(merged).toEqual(['session-1', 'session-2'])
  })

  it('keeps the archive list identity when there is nothing to hide', () => {
    const archived = ['session-1']

    expect(withHiddenSessionIds(archived, new Set())).toBe(archived)
    expect(withHiddenSessionIds(archived, new Set(['session-1']))).toBe(archived)
  })
})
