/**
 * 会话快照到渲染行的投影与可见性判定
 *
 * 可见性规则与官方组件一致：子代理来源永久隐藏
 * 已归档的会话隐藏（归档集是注册表全局的，会话仍留在 `sessionIds` 里以便取消归档时恢复位置）
 * 空白会话只保留当前选中的那一条，作为「新会话」占位行
 *
 * 运行态、完成提醒与运行中子代理数都取自官方统一状态快照（`useSessionStatus`）
 * 它与摘要里那份 `running` 的分工照官方 `sessionNode`，状态快照优先，摘要只作兜底
 */
import type {
  SessionListState,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionRow } from './types.ts'

/** 会话是否为侧边栏不展示的来源：子代理与侧栏会话都不进列表 */
function isHiddenOrigin(summary: SessionSummary): boolean {
  return summary.origin === 'subagent' || summary.origin === 'side'
}

/**
 * 当前选中的会话在列表里对应的那一行
 *
 * 选中事实落在会话自己的保留计数上
 * 主视图显示 subagent 或 side 会话时，侧边栏高亮最近的可见祖先：沿 parentId 上溯，遇到缺失父级或环形谱系即停
 * @returns 当前行会话 id，没有选中时为 undefined
 */
export function currentRowSessionId(sessions: SessionListState): string | undefined {
  let current = Object.values(sessions.byId).find(
    (summary) => (summary.retainedBy?.mainView ?? 0) > 0,
  )
  const seen = new Set<string>()
  while (
    (current?.origin === 'subagent' || current?.origin === 'side') &&
    current.parentId !== undefined &&
    !seen.has(String(current.id))
  ) {
    seen.add(String(current.id))
    const parent = sessions.byId[current.parentId]
    if (parent === undefined) break
    current = parent
  }
  return current === undefined ? undefined : String(current.id)
}

/**
 * 判定一个会话是否应该出现在侧边栏
 *
 * 导出给置顶区的投影复用
 * 官方 `pinnedSessionIds` 是注册表全局集合，里面可能有已归档或子代理来源的会话，那些在列表里本就不显示，置顶区也不该显示
 * 两处共用这一条判据，规则改动时不会只改到一边
 * @param summary - 会话摘要
 * @param current - 当前打开的会话 id
 * @param archived - 注册表全局的归档集合
 */
export function isSessionVisible(
  summary: SessionSummary,
  current: string | undefined,
  archived: ReadonlySet<string>,
): boolean {
  if (isHiddenOrigin(summary)) return false
  if (archived.has(String(summary.id))) return false
  return summary.blank !== true || String(summary.id) === current
}

/**
 * 宿主投影里本包用到的那一格
 *
 * `subagentCatalog` 由官方的子代理插件（`dsh-subagent`）声明并填充，本包不依赖那个包
 * 因此只按结构读这一格，官方改形状时这里读不到就退化为 0，不会把整片列表打挂
 */
interface SubagentCatalogProjection {
  values: {
    subagentCatalog?: readonly { id: unknown }[] | undefined
  }
}

/**
 * 数一个会话名下正在运行的直接子代理
 *
 * 子代理目录挂在宿主投影上，官方 `runningChildCount` 读的就是它
 * 本包照同一口径，直接读父会话自己那份目录，不沿 `parentId` 自建脉络
 * 目录缺失（未加载子代理插件、投影尚未到达）时为 0，与官方一致
 * @param sessions - 会话列表快照，子代理自身的运行态从它的摘要兜底
 * @param statuses - 统一状态快照，优先于摘要里的运行态
 * @param parentId - 父会话 id
 */
function runningChildCount(
  sessions: SessionListState,
  statuses: SessionStatusSnapshot,
  parentId: string,
): number {
  const projection = sessions.projectionsBySession?.[
    parentId as never
  ] as SubagentCatalogProjection | undefined
  const catalog = projection?.values.subagentCatalog
  if (catalog === undefined) return 0
  let count = 0
  for (const child of catalog) {
    const id = child.id as never
    const running = statuses.get(id)?.running ?? sessions.byId[id]?.running
    if (running === true) count += 1
  }
  return count
}

/**
 * 上一次投影的结果，按摘要对象本身缓存
 *
 * 流式期间每次活动只替换发生变化的那条摘要（其余对象保持同一引用），按摘要缓存即可
 * 这样未变的行保持同一身份，供行级 memo 比对
 *
 * 用 WeakMap：摘要被替换后旧条目自动回收，不会随会话数增长而堆积
 */
const rowCache = new WeakMap<SessionSummary, SessionRow>()

/** 一行当前会显示的全部动态事实，缓存比对的就是这几格 */
function rowFacts(
  sessions: SessionListState,
  statuses: SessionStatusSnapshot,
  summary: SessionSummary,
): Pick<SessionRow, 'running' | 'runningSubagentCount' | 'completed' | 'failed'> {
  const status = statuses.get(summary.id)
  return {
    running: status?.running ?? summary.running === true,
    runningSubagentCount: runningChildCount(sessions, statuses, String(summary.id)),
    completed: status?.completionUnread === true,
    failed: status?.completionFailed === true,
  }
}

/** 从投影值里取一个字符串字段，形状不对时退回 undefined */
function projectedString(values: unknown, key: string): string | undefined {
  if (values === undefined || values === null) return undefined
  const value = Reflect.get(values as object, key)
  return typeof value === 'string' ? value : undefined
}

/**
 * 一个会话实际工作的目录
 *
 * 与官方 `selectSessionDirectory` 同口径：先读宿主投影的 `workingDirectory`（列表投影面，再读摘要保留的那一份），最后退回摘要里的 `cwd`
 * 行上显示的是会话工作所在的 checkout，分组归属仍看工作区头部登记的原始项目目录
 */
export function sessionDirectory(
  sessions: SessionListState,
  sessionId: string,
): string | undefined {
  const id = sessionId as never
  return (
    projectedString(sessions.projectionsBySession?.[id]?.values, 'workingDirectory') ??
    projectedString(sessions.byId[id]?.projectionValues, 'workingDirectory') ??
    sessions.byId[id]?.cwd
  )
}

/** 把一个会话摘要投影成渲染行，输入未变时复用上一次的对象 */
export function toSessionRow(
  sessions: SessionListState,
  statuses: SessionStatusSnapshot,
  summary: SessionSummary,
): SessionRow {
  const facts = rowFacts(sessions, statuses, summary)
  const directory = sessionDirectory(sessions, String(summary.id))
  const cached = rowCache.get(summary)
  // 动态事实可能由别的会话决定，与摘要本身不同步地变化，因此一并比对
  if (
    cached !== undefined &&
    cached.running === facts.running &&
    cached.runningSubagentCount === facts.runningSubagentCount &&
    cached.completed === facts.completed &&
    cached.failed === facts.failed &&
    cached.cwd === directory
  ) {
    return cached
  }

  const blank = summary.blank === true
  const row: SessionRow = {
    id: String(summary.id),
    // 空白会话不进搜索、也不显示标题：与官方 `sessionTitle` 一样取空串，由渲染期套语言包的「新会话」固定名
    // 存储的标题去掉首尾空白；未命名（空串）由渲染期套语言包的「未命名」固定名，不再回落到目录名或 id
    title: blank ? '' : (summary.title?.trim() ?? ''),
    blank,
    ...facts,
    updatedAt: summary.updatedAt,
    // 空路径与没有路径在这里是同一件事：卡片不显示一行空白的目录
    ...(directory === undefined || directory === '' ? {} : { cwd: directory }),
  }
  rowCache.set(summary, row)
  return row
}

/** 可见性过滤的共同输入 */
interface VisibilityInput {
  byId: Record<string, SessionSummary | undefined>
  archived: Set<string>
  current: string | undefined
}

/** 从会话列表快照里取出反复使用的派生值 */
function visibilityInput(
  sessions: SessionListState,
  archivedSessionIds: readonly string[],
): VisibilityInput {
  return {
    byId: sessions.byId as Record<string, SessionSummary | undefined>,
    archived: new Set(archivedSessionIds.map(String)),
    current: currentRowSessionId(sessions),
  }
}

/**
 * 按工作区区号把会话列表切成段落，供每个工作区各自分组
 *
 * 归档、子代理与空白会话按可见性规则过滤，因此归档过的会话不会出现在侧边栏
 * @param statuses - 统一状态快照，缺省时只有摘要里的运行态可用，运行中的子代理因此数不出来
 */
export function groupSessionsByWorkspace(
  sessions: SessionListState,
  workspaces: readonly WorkspaceView[],
  archivedSessionIds: readonly string[] = [],
  statuses: SessionStatusSnapshot = new Map(),
): Map<string, SessionRow[]> {
  const result = new Map<string, SessionRow[]>()
  const { byId, archived, current } = visibilityInput(sessions, archivedSessionIds)

  for (const workspace of workspaces) {
    const rows = workspace.sessionIds
      .map(id => byId[String(id)])
      .filter((s): s is SessionSummary =>
        s !== undefined && isSessionVisible(s, current, archived)
      )
      .map(s => toSessionRow(sessions, statuses, s))
    result.set(String(workspace.workspaceId), rows)
  }

  return result
}

/**
 * 会话行的显示顺序：新建中的空白会话排最前，其余按最近更新倒序
 *
 * 官方单列表用同一口径，三种段落（分组内、未归组段、平铺列表）都拿它排序，顺序因此不会各说一套
 */
export function compareSessionRows(a: SessionRow, b: SessionRow): number {
  if (a.blank !== b.blank) return a.blank ? -1 : 1
  return b.updatedAt - a.updatedAt
}

/**
 * 带就地置顶的显示顺序：置顶会话排最前，其后仍是「空白会话最前、其余按最近更新倒序」
 *
 * 置顶名次由调用方交进来，它取自置顶段顺序位与官方集合合成后的那一份顺序
 * 比较器自己不读任何全局状态，三种段落各有各的成员集合，读全局只会让「这一段里谁在前」取决于别处
 *
 * 三种段落都要用它：分组内的行、工作区未归组段的行、平铺列表的行
 * 只改其中一处不会报错，只表现为「有的地方置顶了、有的没有」
 * @param pins - 会话 id -> 置顶名次，名次小的在前，未置顶的会话不在其中
 * @param a - 参与比较的一行
 * @param b - 参与比较的另一行
 */
export function compareSessionRowsWithPins(
  pins: ReadonlyMap<string, number>,
  a: SessionRow,
  b: SessionRow,
): number {
  const rankA = pins.get(a.id)
  const rankB = pins.get(b.id)
  // 置顶整段排在未置顶之前，与「空白最前」同属分区，先分区再在区内比
  if (rankA !== undefined || rankB !== undefined) {
    if (rankA === undefined) return 1
    if (rankB === undefined) return -1
    if (rankA !== rankB) return rankA - rankB
  }
  return compareSessionRows(a, b)
}

/**
 * 平铺列表的全部可见会话行，成员与工作区归属无关
 *
 * 可见性判定与工作区视图共用，排序交给消费方按 {@link compareSessionRows} 做
 * @param statuses - 统一状态快照，缺省时只有摘要里的运行态可用
 */
export function flatSessionRows(
  sessions: SessionListState,
  archivedSessionIds: readonly string[] = [],
  statuses: SessionStatusSnapshot = new Map(),
): SessionRow[] {
  const { byId, archived, current } = visibilityInput(sessions, archivedSessionIds)
  const rows: SessionRow[] = []
  for (const id of sessions.ids) {
    const key = String(id)
    const summary = byId[key]
    if (summary === undefined || !isSessionVisible(summary, current, archived)) continue
    rows.push(toSessionRow(sessions, statuses, summary))
  }
  return rows
}

/**
 * 按聚焦范围收窄平铺列表
 *
 * `allowed` 为 undefined 表示没有聚焦、全部保留，无所属的会话不在索引里，聚焦时因此被排除
 * @param rows - 平铺列表的全部可见行
 * @param workspaceOf - 会话 id -> 所属工作区 id，无所属的会话不在其中
 * @param allowed - 聚焦允许出现的工作区，undefined 表示全部
 */
export function flatRowsInFocus(
  rows: readonly SessionRow[],
  workspaceOf: ReadonlyMap<string, string>,
  allowed: readonly string[] | undefined,
): SessionRow[] {
  if (allowed === undefined) return [...rows]
  const permits = new Set(allowed)
  return rows.filter((row) => {
    const workspaceId = workspaceOf.get(row.id)
    return workspaceId !== undefined && permits.has(workspaceId)
  })
}

/**
 * 找出「已归组、但所属工作区还没认领它」的会话
 *
 * 宿主分叉时会先建会话、再把它挂进工作区，而落位写在会话创建那一刻
 * 因此挂载完成之前有一段空窗，分组元数据里已经有它，工作区的成员表里还没有
 * 那段时间既不画进分组（还没归属），也不该画进末尾的未分组桶（它马上就有归属了）。画进去就是一闪
 *
 * 判据只认「记录里写着它属于某个工作区」
 * 删工作区时 `forgetWorkspace` 会清掉那份记录
 * 因此这一格不会把真的无所属会话长期藏起来
 * @param grouped - 分组元数据里出现过的会话 id 集合
 * @param workspaces - 当前工作区，成员表由它们给出
 * @param sessions - 会话列表快照
 * @returns 正在归位的会话 id 集合
 */
export function settlingSessionIds(
  grouped: ReadonlySet<string>,
  workspaces: readonly WorkspaceView[],
  sessions: SessionListState,
): ReadonlySet<string> {
  const accounted = new Set<string>()
  for (const workspace of workspaces) {
    for (const id of workspace.sessionIds) accounted.add(String(id))
  }
  const byId = sessions.byId as Record<string, SessionSummary | undefined>
  const settling = new Set<string>()
  for (const id of grouped) {
    // 成员表里已有它就谈不上归位，列表里没有它也无从渲染
    if (accounted.has(id)) continue
    if (byId[id] === undefined) continue
    settling.add(id)
  }
  return settling
}

/**
 * 收集不属于任何工作区的会话行
 *
 * 删除工作区只移除注册，会话记录会原样保留，官方把这些无所属的会话收进末尾一个隐式的「未分组」区段
 * 这里取同一做法，避免删除工作区后会话在侧边栏彻底消失
 *
 * 跳过正在归位的那些，见 {@link settlingSessionIds}
 * @param settling - 已归组但所属工作区尚未认领的会话，缺省表示不考虑这一段空窗
 */
export function straySessions(
  sessions: SessionListState,
  workspaces: readonly WorkspaceView[],
  archivedSessionIds: readonly string[] = [],
  statuses: SessionStatusSnapshot = new Map(),
  settling: ReadonlySet<string> = new Set(),
): SessionRow[] {
  const { byId, archived, current } = visibilityInput(sessions, archivedSessionIds)

  // 工作区认领过的会话即便不可见（归档等）也不算无所属，否则归档会话会从工作区里「掉」进未分组桶
  const accounted = new Set<string>()
  for (const workspace of workspaces) {
    for (const id of workspace.sessionIds) {
      const key = String(id)
      if (byId[key] !== undefined) accounted.add(key)
    }
  }

  const rows: SessionRow[] = []
  for (const id of sessions.ids) {
    const key = String(id)
    const summary = byId[key]
    if (summary === undefined || accounted.has(key)) continue
    if (settling.has(key)) continue
    if (!isSessionVisible(summary, current, archived)) continue
    rows.push(toSessionRow(sessions, statuses, summary))
  }
  return rows
}

/**
 * 一个会话当前所属的分组 id
 *
 * 读的是落盘的元数据而不是会话行：会话行上没有归属这一格
 * @returns 所属分组 id，不在任何分组里时为空串
 */
export function groupIdOfSession(
  groups: readonly { id: string; sessionIds: readonly string[] }[],
  sessionId: string,
): string {
  for (const group of groups) {
    if (group.sessionIds.includes(sessionId)) return group.id
  }
  return ''
}

/**
 * 一批会话 id 里仍存在且尚未归档的那些
 *
 * 归档入口据此判断有没有可归档的对象，提交时也据此过滤，不把失效或已归档的 id 交给宿主
 */
export function archivableSessionIds(
  sessionIds: readonly string[],
  sessions: SessionListState,
  archivedSessionIds: readonly string[],
): string[] {
  const archived = new Set(archivedSessionIds.map(String))
  const byId = sessions.byId as Record<string, SessionSummary | undefined>
  return sessionIds
    .filter((id) => byId[String(id)] !== undefined && !archived.has(String(id)))
    .map(String)
}
