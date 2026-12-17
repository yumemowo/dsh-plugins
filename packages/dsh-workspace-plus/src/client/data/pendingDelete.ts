/**
 * 删除进行中的乐观隐藏
 *
 * 删除分组或工作区时若同时归档会话，后台要先逐条归档、再删对象；确认那一刻界面就把对象连同会话隐去，
 * 让用户看到的是一次性删除，而不是会话逐条消失后再轮到分组。操作失败时撤回，让宿主快照重新接管显示
 *
 * 纯数据变换，不碰 React 与 DOM
 */
import type { WorkspaceGroupsSnapshot } from '../remote.ts'

/** 一次正在进行的删除，键用于并发操作各自撤回 */
export type PendingDelete = PendingDeleteInput & { readonly key: number }

/** 一次删除的输入：要隐去的对象与随它一起隐去的会话 */
export type PendingDeleteInput =
  | {
      readonly kind: 'group'
      readonly workspaceId: string
      readonly groupId: string
      readonly sessionIds: readonly string[]
    }
  | {
      readonly kind: 'workspace'
      readonly workspaceId: string
      readonly sessionIds: readonly string[]
    }

/**
 * 合出正在删除中的会话 id
 *
 * 组内尚未归档的会话在分组被隐去后会掉进未分组段，因此一并按归档隐藏，等写入落地再撤掉这层隐藏
 */
export function pendingHiddenSessionIds(pending: readonly PendingDelete[]): ReadonlySet<string> {
  const hidden = new Set<string>()
  for (const entry of pending) {
    for (const sessionId of entry.sessionIds) hidden.add(String(sessionId))
  }
  return hidden
}

/** 正在删除中的工作区 id */
export function pendingHiddenWorkspaceIds(pending: readonly PendingDelete[]): ReadonlySet<string> {
  const hidden = new Set<string>()
  for (const entry of pending) {
    if (entry.kind === 'workspace') hidden.add(entry.workspaceId)
  }
  return hidden
}

/**
 * 把正在删除中的会话分组从视图快照里摘掉
 *
 * 只影响分组列表，其余元数据（嵌套归属等）原样保留：指向该分组的归属由嵌套推导按「分组不存在」处理
 * @param snapshot - 宿主快照
 * @param pending - 正在进行的删除
 * @returns 隐去待删分组后的快照，没有待删分组时原样交回
 */
export function hidePendingGroups(
  snapshot: WorkspaceGroupsSnapshot,
  pending: readonly PendingDelete[],
): WorkspaceGroupsSnapshot {
  const targets = pending.filter(
    (entry): entry is Extract<PendingDelete, { kind: 'group' }> => entry.kind === 'group',
  )
  if (targets.length === 0) return snapshot
  const byWorkspace = { ...snapshot.byWorkspace }
  let changed = false
  for (const entry of targets) {
    const groups = byWorkspace[entry.workspaceId]
    if (groups === undefined) continue
    const remaining = groups.filter((group) => group.id !== entry.groupId)
    if (remaining.length === groups.length) continue
    changed = true
    byWorkspace[entry.workspaceId] = remaining
  }
  return changed ? { ...snapshot, byWorkspace } : snapshot
}

/**
 * 把待删的会话并入隐藏集合
 *
 * 渲染按归档集合隐藏会话，因此待删期间直接把它们并进归档集合使用；没有新增时不换引用，避免下游 memo 失效
 * @param archivedSessionIds - 宿主快照里的归档集合
 * @param hidden - 正在删除中的会话 id
 * @returns 渲染用的隐藏集合
 */
export function withHiddenSessionIds(
  archivedSessionIds: readonly string[],
  hidden: ReadonlySet<string>,
): readonly string[] {
  if (hidden.size === 0) return archivedSessionIds
  const archived = new Set(archivedSessionIds.map(String))
  let added = false
  const merged = [...archivedSessionIds]
  for (const sessionId of hidden) {
    if (archived.has(sessionId)) continue
    archived.add(sessionId)
    merged.push(sessionId)
    added = true
  }
  return added ? merged : archivedSessionIds
}
