/**
 * 搜索：本地标题与工作区名的模糊匹配
 *
 * 官方 `ui-workspace` 的搜索是「本地索引 + Host 内容检索」两段合并，本包只做前一段，不接 `session.search`
 * 匹配口径照官方 `sessionSearchIndex`：会话标题与所属工作区名按模糊键（前缀、子串、词首子序列），
 * Session ID 按连续子串键；忽略大小写、全半角与变音符，多词必须全部命中
 *
 * 排序先是匹配分数，同分保持索引的构建顺序（最近更新在前、id 作稳定次序）
 * 结果按 `session.search` 的响应上限截断，被截断时由调用方给出「缩小搜索范围」的提示
 */
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { Group } from '../remote.ts'
import { groupSessionsByWorkspace, straySessions } from './sessions.ts'
import type { SessionRow } from './types.ts'

/** `session.search` 线上的查询长度上限，按 JavaScript UTF-16 码元计 */
export const SEARCH_QUERY_MAX_CODE_UNITS = 500

/**
 * 把一个输入值收进线上的查询契约
 *
 * 去掉 NUL 并按码元数截断，截断点上若正落在一个代理对中间就少取一个码元，否则半个字符会让后端拿到一个孤立代理
 */
export function sanitizeSearchQuery(value: string): string {
  const withoutNul = value.replaceAll('\0', '')
  if (withoutNul.length <= SEARCH_QUERY_MAX_CODE_UNITS) return withoutNul
  let end = SEARCH_QUERY_MAX_CODE_UNITS
  const last = withoutNul.charCodeAt(end - 1)
  const next = withoutNul.charCodeAt(end)
  if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--
  return withoutNul.slice(0, end)
}

/**
 * 一条命中的会话及其归属
 *
 * 归属带上 id 与显示名两份：显示名给结果行拼路径，id 供「打开结果」把这条会话所在的折叠层展开
 * 按名字反查既不可靠（工作区可重名）也会多一次查找
 */
export interface SearchMatch {
  row: SessionRow
  /** 会话所属工作区，无所属工作区时缺省 */
  workspace?: { id: string; title: string }
  /** 会话所属分组，未归组时缺省 */
  group?: { id: string; name: string }
}

/** 一次搜索的结果页 */
export interface SessionSearchResult {
  /** 按匹配分数排序的结果，同分保持最近更新倒序，已按上限截断 */
  matches: SearchMatch[]
  /** 是否还有被上限截掉的结果 */
  hasMore: boolean
}

/** 最近更新在前，id 作稳定次序（id 在列表里唯一） */
function byRecency(a: SearchMatch, b: SearchMatch): number {
  if (b.row.updatedAt !== a.row.updatedAt) return b.row.updatedAt - a.row.updatedAt
  return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0
}

/**
 * 没有工作区归属的会话拿来当搜索标签的目录名
 *
 * 与官方 `workspaceLabel` 同口径：取 cwd 的最后一段（两种分隔符都认），取不到时退回整条路径
 */
function directoryLabel(cwd: string | undefined): string {
  if (cwd === undefined || cwd === '') return ''
  const trimmed = cwd.replace(/[/\\]+$/, '')
  const separator = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const base = trimmed.slice(separator + 1)
  return base !== '' ? base : cwd
}

/**
 * 取一个工作区里「会话 → 所属分组」的索引
 *
 * 元数据里一个会话可能被两个分组同时记录，与渲染布局取同一取舍：以先出现的分组为准
 * @returns 会话 id 到所属分组的映射
 */
function groupsOf(groups: readonly Group[]): Map<string, { id: string; name: string }> {
  const bySession = new Map<string, { id: string; name: string }>()
  for (const group of groups) {
    for (const id of group.sessionIds) {
      if (!bySession.has(id)) bySession.set(id, { id: group.id, name: group.name })
    }
  }
  return bySession
}

/**
 * 在会话列表里按官方本地索引的口径搜索
 *
 * 候选与渲染列表同源：归档、子代理与 side 来源、空闲的空白会话都不进结果，可见性规则因此只有一处（`data/sessions.ts`）
 * 无所属工作区的会话用目录名当标签，与官方 `workspaceLabel(summary.cwd)` 一致
 * @param query - 调用方输入，首尾空白忽略
 * @param limit - 结果条数上限
 * @param statuses - 统一状态快照，透传给行的投影
 * @param settling - 已归组但所属工作区尚未认领的会话，这些不该出现在结果里
 * @returns 命中的结果页，查询为空时没有结果
 */
export function searchSessions(
  sessions: SessionListState,
  workspaces: readonly WorkspaceView[],
  groups: Readonly<Record<string, readonly Group[]>>,
  archivedSessionIds: readonly string[],
  query: string,
  limit: number,
  statuses: SessionStatusSnapshot = new Map(),
  settling: ReadonlySet<string> = new Set(),
): SessionSearchResult {
  const normalized = query.trim()
  if (normalized === '') return { matches: [], hasMore: false }

  const rowsByWorkspace = groupSessionsByWorkspace(
    sessions,
    workspaces,
    archivedSessionIds,
    statuses,
  )
  const candidates: SearchMatch[] = []

  for (const workspace of workspaces) {
    const workspaceId = String(workspace.workspaceId)
    const account = { id: workspaceId, title: workspace.title }
    const groupOf = groupsOf(groups[workspaceId] ?? [])
    for (const row of rowsByWorkspace.get(workspaceId) ?? []) {
      // 空白行是「准备开始一个新会话」的占位，没有可搜的标题
      if (row.blank) continue
      const group = groupOf.get(row.id)
      candidates.push(group === undefined ? { row, workspace: account } : { row, workspace: account, group })
    }
  }

  for (const row of straySessions(sessions, workspaces, archivedSessionIds, statuses, settling)) {
    if (row.blank) continue
    candidates.push({ row })
  }

  candidates.sort(byRecency)
  const index = new TextSearchIndex(candidates, (match) => ({
    fuzzy: [match.row.title, match.workspace?.title ?? directoryLabel(match.row.cwd)],
    substring: [match.row.id],
  }))
  const matches = index.search(normalized)
  return { matches: matches.slice(0, limit), hasMore: matches.length > limit }
}
