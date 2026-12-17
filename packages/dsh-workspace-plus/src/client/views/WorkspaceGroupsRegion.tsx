/**
 * 侧边栏的工作区浏览区域
 *
 * 这是 `sidebar.workspaces` 的接替者，该插槽是 single 类型，本包以 `priority: -1` 注册从而成为渲染者
 * 官方 ui-workspace 的同名注册仍留在注册表中但不再渲染
 *
 * 本模块负责状态与编排：全部浮层草稿，以及把快照切成每个工作区的布局
 * 行的外观与菜单分别由 views/ 下的组件负责
 *
 * 只有用户创建的分组才有分组头，未归组的会话直接平铺在工作区下，与原生会话列表一致
 * 折叠状态按「工作区」与「工作区+分组」分别记录，因此不同工作区、不同分组之间互不影响
 *
 * 不属于任何工作区的会话（例如工作区被删除后遗留的会话）收进末尾一个隐式的「未分组」区段
 * 那是工作区一级的容器，与本包在工作区内刻意不造「未分组分组」的取舍无关
 *
 * 这一层按「数据源 / 派生 / 交互状态 / 命令 / 渲染」分段，段间有分节标记
 * 这些 hook 的消费方只有本文件的 `WorkspaceGroupsRegion`，因此与容器同处一个文件
 * 三块渲染区各是 views/ 下的一个模块，只声明自己真正消费的那几格形状
 */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceListPhase, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, RefObject } from 'react'
import { EMPTY_PICKER_STATE } from '../../pickerState.ts'
import type { AddWorkspaceActions, OfficialSessionActions, RegionActions, RegionDataHooks } from '../actions.ts'
import { focusListing, listRoot } from '../data/outline.ts'
import { planWorkspaceMove } from '../data/move.ts'
import type { WorkspaceMoveTarget } from '../data/move.ts'
import { descendantsOf, deriveNesting, nearestAncestorForPath } from '../data/nest.ts'
import type { Nesting } from '../data/nest.ts'
import {
  adoptionVisibility,
  focusedWorkspaceIds,
  pickerSections,
  resolveFocus,
  rootPickerEntries,
} from '../data/picker.ts'
import type { PickerEntry } from '../data/picker.ts'
import { searchSessions } from '../data/search.ts'
import type { SearchMatch, SessionSearchResult } from '../data/search.ts'
import {
  compareSessionRowsWithPins,
  flatRowsInFocus,
  flatSessionRows,
  groupSessionsByWorkspace,
  currentRowSessionId,
  settlingSessionIds,
  straySessions,
  archivableSessionIds,
} from '../data/sessions.ts'
import { frontPinnedRows, pinRanks, pinnedEntries, reconcilePinned } from '../data/pinned.ts'
import {
  hidePendingGroups,
  pendingHiddenSessionIds,
  pendingHiddenWorkspaceIds,
  withHiddenSessionIds,
} from '../data/pendingDelete.ts'
import type { PendingDelete, PendingDeleteInput } from '../data/pendingDelete.ts'
import {
  adoptWrite,
  initialBookkeeping,
  requestReload,
  settleReload,
} from '../data/snapshotState.ts'
import type { SnapshotBookkeeping } from '../data/snapshotState.ts'
import { PINNED_KEY } from '../data/dnd/protocol.ts'
import { useOutline } from '../hooks/useOutline.ts'
import { stretchDragPlan } from '../data/dnd/plan.ts'
import { debugWarn } from '../utils/debug.ts'
import { indexOutline } from '../data/dnd/outlineIndex.ts'
import type { RootListing } from '../data/outline.ts'
import type { SessionRow } from '../data/types.ts'
import type { HostInfo } from '../hostInfo.ts'
import { regionLabels } from '../labels.ts'
import type { RegionLabels } from '../labels.ts'
import type { RegionTranslate } from '../locales.ts'
import { PARENT_GROUP_ITEM, VIRTUAL_WORKSPACE_ITEM, VIRTUAL_WORKSPACE_PREFIX, parseParentGroupId } from '../menus.tsx'
import {
  DEFAULT_FORK_FOLLOWS_SOURCE_GROUP,
  DEFAULT_PINNED_LIMIT,
  DEFAULT_PINNED_VISIBLE_COUNT,
  normalizeSnapshot,
} from '../remote.ts'
import type { Group, WorkspaceGroupsSnapshot } from '../remote.ts'
import { ALL_ENTRIES, sameAddress, virtualAddress, workspaceAddress } from '../../rootEntry.ts'
import type { RootEntryAddress } from '../../rootEntry.ts'
import { PINNED_SLOT_KEY } from '../data/pinned.ts'
import { useFlipMarker } from '../useFlipMarker.ts'
import { UNGROUPED_KEY, expandedAt, indicatorOf, modeOf, pinnedOf, sessionGroupExpansionOf, sessionGroupKey, virtualExpansionOf, workspaceExpansionOf } from '../store/viewMode.ts'
import type { SessionGroupRef, ViewModeStoreHandle } from '../store/viewMode.ts'
import { NoticeToast } from './components/NoticeToast.tsx'
import { notifyArchiveOutcome } from '../archiveNotice.ts'
import { RegionLocaleProvider } from '../hooks/useLocale.ts'
import { ExpansionProvider } from '../hooks/useExpansion.ts'
import type { Expansion } from '../hooks/useExpansion.ts'
import { SessionScopesProvider } from '../hooks/useSessionScopes.ts'
import type { SessionScopes } from '../hooks/useSessionScopes.ts'
import { sessionScopeKey } from '../data/collapse.ts'
import type { SessionScopeRef } from '../data/collapse.ts'
import { DndProvider } from '../hooks/useDnd.ts'
import { useStandardHooks } from '../hooks/useStandardHooks.ts'
import { LocalViewOptionsProvider } from '../hooks/useLocalViewOptions.ts'
import type { LocalViewOptions } from '../hooks/useLocalViewOptions.ts'
import type { RegionLocale } from '../hooks/useLocale.ts'
import { RegionDialogs } from './RegionDialogs.tsx'
import type { RegionDialogActions, RegionOverlay } from './RegionDialogs.tsx'
import { RegionHeaderArea, RegionRailHeader } from './RegionHeaderArea.tsx'
import type { RegionHeaderCommands, RegionHeaderOverlays } from './RegionHeaderArea.tsx'
import { PinnedSection } from './PinnedSection.tsx'
import { RegionListArea } from './RegionListArea.tsx'
import type {
  RegionListCommands,
  RegionListEdits,
  SessionRowScope,
  WorkspaceNodeScope,
} from './RegionListArea.tsx'
import { useSearch } from './SearchControl.tsx'
import type { SearchState } from './SearchControl.tsx'
import { WorkspaceRail } from './WorkspaceRail.tsx'
import styles from './WorkspaceGroupsRegion.module.css'

// ── 本文件的形状 ──

/** 组件消费的 props，全局数据 hook + 注入的动作 + store 座位 + 两个文案座位 + shell 的宽窄状态 */
export type WorkspaceGroupsProps = RegionDataHooks &
  RegionActions &
  PropsStore<ViewModeStoreHandle> & {
    /** shell 折叠状态：宽栏渲染完整内容，窄栏只渲染展开入口 */
    wide: boolean
    /** 窄栏图标请求展开侧边栏 */
    expandSidebar: () => void
    /** 本包命名空间的翻译座位，由插槽在渲染期绑定当前语言 */
    t: RegionTranslate
  }

/** 全局快照与宿主数据 hook 的读数，只随快照与座位变化 */
interface RegionSources {
  labels: RegionLabels
  workspaces: readonly WorkspaceView[]
  archivedSessionIds: readonly string[]
  /** 注册表全局的置顶集合，最近置顶在最前 */
  pinnedSessionIds: readonly string[]
  /** 工作区列表的到达阶段，`pending` 期间 `items` 还是空的，清理记录要看它 */
  phase: WorkspaceListPhase
  sessions: SessionListState
  statusSnapshot: SessionStatusSnapshot
  home: string | undefined
  /** 官方会话操作与相对时间 */
  official: OfficialSessionActions
  /** directoryFlow 洞是否被占用，决定「添加工作区」入口是否出现 */
  flowOccupied: boolean
}

/** 分组快照与它的读写路径 */
interface SnapshotFeed {
  snapshot: WorkspaceGroupsSnapshot
  /** 执行一次「宿主回整份快照」的改动 */
  apply: (action: Promise<WorkspaceGroupsSnapshot>) => Promise<void>
}

/** 工作区与根节点的派生布局 */
interface RegionLayout {
  workspaceIds: string[]
  workspaceById: ReadonlyMap<string, WorkspaceView>
  /** 取一个工作区的 cwd，缺省表示它没有可用路径，那个工作区因此不会被嵌套 */
  pathOfWorkspace: (workspaceId: string) => string | undefined
  /** workspaceId -> 它所属的虚拟工作区分组 id，空串表示不在任何虚拟工作区里 */
  virtualOfWorkspace: (workspaceId: string) => string
  nesting: Nesting
  listing: RootListing
  pickerEntries: PickerEntry[]
  picker: ReturnType<typeof pickerSections>
  /** 第二行显示的文案，没有聚焦时是「全部工作区」 */
  currentFocus: string
  /** 解析过的聚焦条目，解析不到时为 undefined，表示「全部工作区」 */
  resolvedFocus: PickerEntry | undefined
  /** 聚焦生效后的切分 */
  focusedListing: RootListing
  /** 真的聚焦在某一片内容上时，「未分组」区段整段隐藏 */
  focused: boolean
  /** 会被解除嵌套的子工作区显示名，工作区已被删掉时退回 id，名单因此不会出现空行 */
  groupedChildLabels: readonly string[]
}

/**
 * 区域内的交互状态
 *
 * 八个互斥浮层收在一个 `overlay` 槽里，任意时刻至多开一个由类型保证
 * 折叠态不在这里：它是浏览器本地 store 里的值，读与取反经 `useExpansion.ts` 的 hook 下发
 * 这一层不做任何决策，只交出状态与它们的读写入口
 */
interface RegionUiState {
  overlay: RegionOverlay | null
  /** 打开一个浮层，或置空收起，同一时刻只有这一格 */
  openOverlay: (overlay: RegionOverlay | null) => void
  /** 下拉菜单的开合，菜单面板与触发器分处两个组件，状态因此留在这一层 */
  pickerOpen: boolean
  setPickerOpen: (next: boolean | ((open: boolean) => boolean)) => void
  pickerTrigger: RefObject<HTMLButtonElement | null>
  /** 视图选项面板的开合与触发器，与下拉菜单同一套分工 */
  viewOptionsOpen: boolean
  setViewOptionsOpen: (next: boolean | ((open: boolean) => boolean)) => void
  viewOptionsTrigger: RefObject<HTMLButtonElement | null>
  /** 从搜索结果打开、等待滚进可视区的那一行，滚动完成后由行自己回报清除 */
  revealSessionId: string | undefined
  setRevealSessionId: (next: string | undefined | ((current: string | undefined) => string | undefined)) => void
  /** 被打开的那一行滚进可视区后清掉标记，避免它在后续重新挂载时再滚一次 */
  acknowledgeReveal: (sessionId: string) => void
  /**
   * 各区段溢出展开的记录，键由 `sessionScopeKey` 交出
   *
   * 与另外三层折叠态不同源：它不落盘（和官方那条溢出按钮同一取舍），因此留在这一层而不是 store
   */
  sessionScopes: Record<string, boolean>
  /** 改写一条区段记录，`undefined` 表示删掉 */
  writeSessionScope: (key: string, expanded: boolean | undefined) => void
}

/**
 * 折叠态的写入口，只有区域容器用得到
 *
 * 读与取反面向所有消费方、走 `useExpansion.ts` 的 hook，这三个是揭示 / 新建会话前的编排，不对外下发
 */
interface ExpansionCommands {
  /** 写到展开，已经生效展开的不重复写 */
  expandWorkspace: (key: string) => void
  expandVirtualWorkspace: (key: string) => void
  expandGroup: (ref: SessionGroupRef) => void
}

/**
 * 折叠态在区域里的整份交界面
 *
 * `read` 经 context 下发给所有消费方，另两格只有容器用得到
 */
interface ExpansionValue {
  read: Expansion
  commands: ExpansionCommands
  /** 摘掉工作区层里已经不存在的工作区的记录 */
  retainWorkspaceKeys: (keys: readonly string[]) => void
}

/** 平铺列表不渲染时交出的空行集，恒定同一份引用，避免每次渲染换新数组 */
const EMPTY_ROWS: readonly SessionRow[] = []

/** 一个还没有会话的工作区：序列按 id 取行时缺格落到这一份，同样要恒定同一份引用 */
const EMPTY_SESSION_ROWS: readonly SessionRow[] = []

/** 一个还没有会话分组的工作区，理由同上 */
const EMPTY_GROUPS: readonly Group[] = []

/** 不做就地置顶时的空名次表，恒定同一份引用 */
const NO_PINS: ReadonlyMap<string, number> = new Map()

// ── 数据源 ──

/**
 * 读取全部全局数据源
 *
 * 四个 hook 都走 shell 注入的全局选择器，因此这一层不依赖 `ctx`
 * 文案表按三个翻译座位缓存：它每次渲染都是新对象，里面的函数会直接传给行组件
 * 缓存的是投影结果而不是译文——三个 `t` 都在调用时才读当前语言，因此语言切换后重新调用拿到的仍是新译文
 */
function useRegionSources(props: WorkspaceGroupsProps): RegionSources {
  const {
    t,
    tWorkspace,
    tSidebar,
    useWorkspaces,
    useSessions,
    useSessionStatus,
    useDirectoryFlow,
    useHostInfo,
  } = props

  const labels = useMemo(() => regionLabels(t, tWorkspace, tSidebar), [t, tWorkspace, tSidebar])

  const workspaces = useWorkspaces((state) => state.items) as readonly WorkspaceView[]
  // 归档集是注册表全局的，归档会话仍留在工作区的 sessionIds 里，必须显式过滤，否则已归档的会话会继续出现在列表里
  const archivedSessionIds = useWorkspaces((state) => state.archivedSessionIds) as readonly string[]
  // 置顶集合同样是注册表全局的，最近置顶在最前，它与 items / archivedSessionIds 在同一次快照里
  // 缺格时按空表读：这一格拿不到就抛错的话，整片区域（对照模式下还包括承载它的右侧栏）会一起打挂
  const pinnedSessionIds =
    (useWorkspaces((state) => state.pinnedSessionIds) as readonly string[] | undefined) ?? []
  const phase = useWorkspaces((state) => state.phase) as WorkspaceListPhase
  const sessions = useSessions((state) => state) as SessionListState
  // 待交互 / 运行 / 完成提醒是同一个事实源的三个字段，等待审批时会话可能并不在 running，因此必须单独读，不能从会话摘要里推
  const statusSnapshot = useSessionStatus((state) => state) as SessionStatusSnapshot
  const flowOccupied = useDirectoryFlow((occupied) => occupied) as boolean
  // 宿主 home 用于把工作区目录缩写成 `~`。走全局标准 hook 而不是 inject
  // 渲染器会缓存注册项的 inject 结果整个注册周期，在 inject 里读会冻结在首次渲染那一刻
  const home = useHostInfo((info: HostInfo) => info.home) as string | undefined

  // 官方动作与文案的解析放在渲染期：渲染器会缓存注册项的 inject 结果
  // 在 inject 里投影文案会冻结在首次渲染那一刻
  const official = props.official()

  return {
    labels,
    workspaces,
    archivedSessionIds,
    pinnedSessionIds,
    phase,
    sessions,
    statusSnapshot,
    home,
    official,
    flowOccupied,
  }
}

/**
 * 把 store 座位投影成视图选项偏好
 *
 * 读走选择器 hook、写走 actions，与官方 ui-workspace 的 groupBy 同一套
 * 各字段是「加过的」可选格：持久化引擎读盘时整份替换状态，早于该字段写入的那份 JSON 里没有它
 * 引擎不给合并钩子，因此一律经 `…Of` 归一，不直接读字段
 * @param props - 区域 props，只用它的 store 座位两格
 * @returns 当前值与各自的写入口
 */
function useLocalViewOptionsValue(props: WorkspaceGroupsProps): LocalViewOptions {
  const { useStore, actions } = props
  const mode = modeOf(useStore((state) => state))
  const indicator = indicatorOf(useStore((state) => state))
  const pinnedOptions = pinnedOf(useStore((state) => state))
  const { setMode, setIndicator, setPinned } = actions
  // value 身份要稳定：它经 context 交给每一行，每次渲染新建会让行级 memo 全部失效
  return useMemo(
    () => ({ mode, indicator, setMode, setIndicator, pinnedOptions, setPinned }),
    [mode, indicator, setMode, setIndicator, pinnedOptions, setPinned],
  )
}

// ── 快照 ──

/**
 * 元数据不可用时的空快照
 *
 * 拉取失败与首帧之前都退化成它：全部分组消失，会话仍按未归组平铺，界面可用
 */
const EMPTY_SNAPSHOT: WorkspaceGroupsSnapshot = {
  byWorkspace: {},
  nesting: {},
  workspaceGroups: [],
  picker: EMPTY_PICKER_STATE,
  nested: true,
  orderSlots: {},
  pinnedVisibleCount: DEFAULT_PINNED_VISIBLE_COUNT,
  pinnedLimit: DEFAULT_PINNED_LIMIT,
  forkFollowsSourceGroup: DEFAULT_FORK_FOLLOWS_SOURCE_GROUP,
}

/**
 * 分组快照的加载与改动
 *
 * 宿主每个变更方法都回整份快照（见宿主 `service.ts`），直接采用它就不必再拉一次
 *
 * 快照有三个来源：就绪信号与推送触发的 reload 、写入方法的返回值、以及写入失败后的 reload 
 * 它们并发到达，「谁可以覆盖谁」与「什么时候不必再发」的规则收在 `data/snapshotState.ts` 里
 * 这里只把判定结果落到状态上
 *
 * 失败只留痕、不清空：之前拿到的那份仍是最后一次已知的好数据，清掉会让所有分组消失、会话退回未归组
 */
function useSnapshotFeed(
  loadGroups: RegionActions['loadGroups'],
  onReady: RegionActions['onReady'],
): SnapshotFeed {
  const [snapshot, setSnapshot] = useState<WorkspaceGroupsSnapshot>(EMPTY_SNAPSHOT)

  /** 调度记账，规则见 `data/snapshotState.ts` */
  const bookkeeping = useRef<SnapshotBookkeeping>(initialBookkeeping())
  /** 组件是否还在，卸载之后回来的响应不再落状态 */
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /**
   * 重新拉取 snapshot
   *
   * 已有在途时不并发第二次，只记下「落地后还要再来一次」——并发发出去的响应之间没有先后
   * 谁先回来取决于网络，而它们各自都可能被当成最新的那份
   */
  const reload = useCallback(function issueReload(): void {
    const requested = requestReload(bookkeeping.current)
    bookkeeping.current = requested.state
    if (requested.issue === undefined) return
    const issue = requested.issue
    loadGroups()
      .then((next) => {
        if (!mounted.current) return
        const settled = settleReload(bookkeeping.current, issue)
        bookkeeping.current = settled.state
        if (settled.adopt) setSnapshot(normalizeSnapshot(next))
        if (settled.followUp) issueReload()
      })
      .catch(() => {
        if (!mounted.current) return
        // 失败同样要走一次落地：不结掉在途状态，之后的推送就再也发不出 reload 
        const settled = settleReload(bookkeeping.current, issue)
        bookkeeping.current = settled.state
        debugWarn('snapshot reload failed')
        if (settled.followUp) issueReload()
      })
  }, [loadGroups])

  useEffect(() => {
    reload()
  }, [reload])

  // 首次拉取可能早于远程数据面就绪（requireApi 抛错被上面的 catch 吞掉）
  // 就绪信号到达时 reload 一次，否则已落盘的分组要等下一次改动才会出现
  useEffect(() => onReady(() => reload()), [onReady, reload])

  const apply = useCallback(
    (action: Promise<WorkspaceGroupsSnapshot>): Promise<void> => {
      return action.then(
        (next) => {
          if (!mounted.current) return
          const normalized = normalizeSnapshot(next)
          debugWarn('snapshot applied', {
            groups: normalized.workspaceGroups.map(
              (group) => group.id + '[' + group.workspaceIds.join('|') + ']',
            ),
          })
          // 写入的返回值比任何在途 reload 都新，采用它时把序号一并推进
          bookkeeping.current = adoptWrite(bookkeeping.current)
          setSnapshot(normalized)
        },
        (reason: unknown) => {
          // 写入被宿主拒绝时界面已经画过落点，用户看到的是「拖了没反应」
          // 这一条不受调试开关管：它标记的就是「本该落下去却没落下」的分叉
          debugWarn('group change failed', reason)
          reload()
        },
      )
    },
    [reload],
  )

  return { snapshot, apply }
}

// ── 派生布局 ──

/**
 * 把工作区快照与分组元数据切成渲染布局
 *
 * 工作区 id 按宿主顺序排（`workspaces` 本身就是那个顺序），因此没有建过工作区分组时 `loose` 就是全部工作区
 * 这一层不改变任何行的位置——界面与没有这个功能时完全一致
 * 子工作区与父工作区的关系不落盘，每次都从 cwd 现推，落盘的归属只决定「渲染在哪个分组里」
 */
function useRegionLayout(
  workspaces: readonly WorkspaceView[],
  snapshot: WorkspaceGroupsSnapshot,
  labels: RegionLabels,
): RegionLayout {
  const workspaceIds = useMemo(
    () => workspaces.map((workspace) => String(workspace.workspaceId)),
    [workspaces],
  )

  /**
   * workspaceId -> 工作区视图
   *
   * 根节点按 id 排布（分组里记的也是 id），渲染每行时都要按 id 取回视图
   * 流式期间每次活动都会重渲染整片区域，逐个 `find` 会让这一层退化成与工作区数平方成正比
   * 索引只随工作区快照重建一次
   */
  const workspaceById = useMemo(() => {
    const index = new Map<string, WorkspaceView>()
    for (const workspace of workspaces) index.set(String(workspace.workspaceId), workspace)
    return index
  }, [workspaces])

  /**
   * 取一个工作区的 cwd，缺省表示它没有可用路径，那个工作区因此不会被嵌套
   *
   * 是 `useCallback` 而不是每次渲染新建：它以 `layout` 的一格身份进入 `selectParentGroup` 的依赖数组
   * 每渲染新建一份会让那个 `useCallback` 每次渲染都判定为依赖变过，缓存失效
   */
  const pathOfWorkspace = useCallback(
    (workspaceId: string): string | undefined => workspaceById.get(workspaceId)?.path,
    [workspaceById],
  )

  /**
   * workspaceId -> 它所属的虚拟工作区分组 id，空串表示不在任何虚拟工作区里
   *
   * 虚拟工作区归属由根节点布局交出，那一层已经把「哪些工作区在哪个虚拟分组里」算过一遍
   */
  const virtualOfWorkspace = useMemo(() => {
    const index = new Map<string, string>()
    for (const section of snapshot.workspaceGroups) {
      for (const workspaceId of section.workspaceIds) index.set(workspaceId, section.id)
    }
    return (workspaceId: string): string => index.get(workspaceId) ?? ''
  }, [snapshot.workspaceGroups])

  /**
   * 子工作区嵌套的推导
   *
   * 路径关系不落盘，每次都从 cwd 现推，落盘的归属只决定「渲染在哪个分组里」，是否成父工作区与子工作区恒由路径决定
   * 开关关着时推导结果里每个工作区都是自己那个容器的顶层，界面因此与没有这个特性时完全一致
   */
  const nesting = useMemo(
    () =>
      deriveNesting({
        enabled: snapshot.nested,
        workspaceIds,
        pathOf: pathOfWorkspace,
        virtualOf: virtualOfWorkspace,
        bindingOf: (workspaceId) => snapshot.nesting[workspaceId],
        groupIdsOf: (workspaceId) =>
          new Set((snapshot.byWorkspace[workspaceId] ?? []).map((group) => group.id)),
      }),
    // pathOf 随 workspaceById 变
    [snapshot, workspaceIds, workspaceById, virtualOfWorkspace],
  )

  /**
   * 根节点布局
   *
   * 开启嵌套时每一段只列该容器里的顶层工作区，被嵌套的那些在父工作区体内渲染
   * 关掉时每个工作区都散回自己那个虚拟分组（或根节点），与没有这个特性时逐行一致
   */
  const listing = useMemo(
    () => listRoot({ workspaceIds, virtualGroups: snapshot.workspaceGroups ?? [], nesting }),
    [workspaceIds, snapshot.workspaceGroups, nesting],
  )

  /**
   * 下拉菜单里的条目与三个分区
   *
   * 与列表取自同一次切分，因此「全部」分区的顺序与刚才那一屏逐行对应
   * 开启嵌套时子工作区也列出并按层级缩进，它们可能已被置顶，不列出来那些记录就成了指向不存在条目的死条目
   */
  const pickerEntries = useMemo(
    () => rootPickerEntries(listing, workspaceById, snapshot.nested ? nesting : undefined),
    [listing, workspaceById, nesting, snapshot.nested],
  )
  const picker = useMemo(
    () => pickerSections(pickerEntries, snapshot.picker),
    [pickerEntries, snapshot.picker],
  )
  /**
   * 当前聚焦的条目
   *
   * 解析不到（聚焦的条目已经被删掉或解散）时当作没有聚焦
   * 记录比列表活得久，直接按那个地址过滤会让列表整片空掉，而第二行还写着一个已经不存在的名字
   */
  const resolvedFocus = resolveFocus(pickerEntries, snapshot.picker.focused)
  const currentFocus = resolvedFocus?.label ?? labels.picker.all
  /**
   * 聚焦生效后的根节点布局
   *
   * 聚焦一个工作区分组时列表里不再重复渲染组头（第二行已经写着组名），因此这一层只交出组内工作区
   */
  const focusedListing = useMemo(
    () => focusListing(listing, resolvedFocus?.address ?? ALL_ENTRIES),
    [listing, resolvedFocus],
  )
  const focused = resolvedFocus !== undefined

  /**
   * 当前被放进某个分组的子工作区，按列表里的顺序
   *
   * 关掉嵌套时它就是会被解除嵌套的那批，因此确认框的名单与提示都从这一份来
   */
  const groupedChildIds = useMemo(
    () => workspaceIds.filter((id) => nesting.bindingOf(id) !== undefined),
    [nesting, workspaceIds],
  )
  const groupedChildLabels = useMemo(
    () => groupedChildIds.map((id) => workspaceById.get(id)?.title ?? id),
    [groupedChildIds, workspaceById],
  )

  return {
    workspaceIds,
    workspaceById,
    pathOfWorkspace,
    virtualOfWorkspace,
    nesting,
    listing,
    pickerEntries,
    picker,
    currentFocus,
    resolvedFocus,
    focusedListing,
    focused,
    groupedChildLabels,
  }
}

// ── 交互状态 ──

/**
 * 区域内的交互状态
 *
 * 折叠态不在这一层：它是浏览器本地 store 里的值，读与取反走 `useExpansion.ts` 的 hook
 */
function useRegionUiState(): RegionUiState {
  const [overlay, openOverlay] = useState<RegionOverlay | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerTrigger = useRef<HTMLButtonElement>(null)
  const [viewOptionsOpen, setViewOptionsOpen] = useState(false)
  const viewOptionsTrigger = useRef<HTMLButtonElement>(null)
  const [revealSessionId, setRevealSessionId] = useState<string | undefined>(undefined)

  const acknowledgeReveal = useCallback((sessionId: string) => {
    setRevealSessionId((current) => (current === sessionId ? undefined : current))
  }, [])

  const [sessionScopes, setSessionScopes] = useState<Record<string, boolean>>({})
  /**
   * 改写一条区段记录
   *
   * 翻转、写到展开、删掉三种写法都归到这一处：它们改的是同一张表
   * 收显式值而不是取反函数：取反要先读出当前值，而那个值可能来自别处的默认
   */
  const writeSessionScope = useCallback((key: string, next: boolean | undefined) => {
    setSessionScopes((current) => {
      if (next === undefined) {
        if (current[key] === undefined) return current
        const { [key]: _dropped, ...rest } = current
        return rest
      }
      if (current[key] === next) return current
      return { ...current, [key]: next }
    })
  }, [])

  return {
    overlay,
    openOverlay,
    pickerOpen,
    setPickerOpen,
    pickerTrigger,
    viewOptionsOpen,
    setViewOptionsOpen,
    viewOptionsTrigger,
    revealSessionId,
    setRevealSessionId,
    acknowledgeReveal,
    sessionScopes,
    writeSessionScope,
  }
}

/**
 * 把 store 座位的三层折叠态与层级推导演成读、取反与写入口
 *
 * 三份记录只装「用户显式选过的展开态」，键缺席表示用户从未碰过这一层
 * 缺省由结构现推（没有父工作区的展开、会话分组折叠…），因此读之前一律先归一到空记录
 * 写入口都是显式赋值（`set…(…)`）而不是取反：取反要先读出当前生效值，而那个值依赖默认推导
 * 生效判据是「用户显式选择 + 结构默认」的合成，因此工作区层要 `nesting`、另两层只要记录
 * @param props - 区域 props，只用它的 store 座位两格
 * @param nesting - 层级推导结果，工作区层的默认由它给出
 */
function useExpansionValue(props: WorkspaceGroupsProps, nesting: Nesting): ExpansionValue {
  const { useStore, actions } = props
  const workspaceExpanded = workspaceExpansionOf(useStore((state) => state))
  const virtualExpanded = virtualExpansionOf(useStore((state) => state))
  const sessionGroupExpanded = sessionGroupExpansionOf(useStore((state) => state))
  const { setWorkspaceExpanded, setVirtualWorkspaceExpanded, setSessionGroupExpanded } = actions

  /**
   * 面向所有消费方的读数与取反
   *
   * 依赖列的是输入（记录、setter 与层级推导）而不是函数名：函数在内部定义
   * 新增一层折叠态时只需补进这里，不会出现「加了函数忘了补依赖」那种静默持有过时闭包的情形
   * 工作区层的默认按结构分层：没有父工作区的（含末尾「未分组」桶的哨兵空串）默认展开，子工作区默认折叠
   * 判据是 `ancestorsOf` 的长度而不是官方那套「有孩子就展开」——`repo/src` 有父工作区也有子工作区，这里折叠、官方展开
   */
  const read = useMemo((): Expansion => {
    const isWorkspaceExpanded = (key: string) =>
      expandedAt(workspaceExpanded, key, nesting.ancestorsOf(key).length === 0)
    const isVirtualWorkspaceExpanded = (key: string) => expandedAt(virtualExpanded, key, true)
    const isGroupExpanded = (ref: SessionGroupRef) =>
      expandedAt(sessionGroupExpanded, sessionGroupKey(ref), false)
    return {
      isWorkspaceExpanded,
      isVirtualWorkspaceExpanded,
      isGroupExpanded,
      toggleWorkspace: (key) => setWorkspaceExpanded(key, !isWorkspaceExpanded(key)),
      toggleVirtualWorkspace: (key) =>
        setVirtualWorkspaceExpanded(key, !isVirtualWorkspaceExpanded(key)),
      toggleGroup: (ref) => setSessionGroupExpanded(ref, !isGroupExpanded(ref)),
    }
  }, [
    workspaceExpanded,
    virtualExpanded,
    sessionGroupExpanded,
    nesting,
    setWorkspaceExpanded,
    setVirtualWorkspaceExpanded,
    setSessionGroupExpanded,
  ])

  /**
   * 把某一层写到展开，除非它已经显式展开
   *
   * 揭示与新建会话前都走它：这两处要的是「展开」这个结果，而不是「写一条记录」
   * 判据看的是记录而不是生效值：默认折叠的层（子工作区、会话分组）靠这条把缺席的键补上，缺了它就看不见目标行
   * 已经显式为 `true` 的层跳过，它的生效态本就是展开，重复写只会多一条无用的键
   */
  const commands = useMemo((): ExpansionCommands => {
    return {
      expandWorkspace: (key) => {
        if (workspaceExpanded[key] === true) return
        setWorkspaceExpanded(key, true)
      },
      expandVirtualWorkspace: (key) => {
        if (virtualExpanded[key] === true) return
        setVirtualWorkspaceExpanded(key, true)
      },
      expandGroup: (ref) => {
        if (sessionGroupExpanded[sessionGroupKey(ref)] === true) return
        setSessionGroupExpanded(ref, true)
      },
    }
  }, [
    workspaceExpanded,
    virtualExpanded,
    sessionGroupExpanded,
    setWorkspaceExpanded,
    setVirtualWorkspaceExpanded,
    setSessionGroupExpanded,
  ])

  return { read, commands, retainWorkspaceKeys: actions.retainWorkspaceKeys }
}

// ── 展开编排 ──

/**
 * 展开一个新采纳的工作区与它的父工作区链
 *
 * 新工作区此刻还不在嵌套推导里，`ancestorsOf` 对它返回空链，因此父工作区要按 cwd 路径现查
 * 找得到父工作区就说明它会渲染在那个父工作区体内，那一层默认折叠，必须写展开，否则新会话落在看不见的撑开体里
 * 新工作区那一格也要写：它进列表后按路径有自己的父工作区、同样默认折叠，此刻按生效值判断只会看到「默认展开」这个假象
 * 关掉嵌套、或找不到父工作区时不写任何记录——那时它落成自己那个容器的顶层，本来就默认展开，写了等于把「用户没碰过」变成「用户选了展开」
 */
function revealNewWorkspace(
  nested: boolean,
  workspaceId: string,
  path: string,
  layout: RegionLayout,
  expansion: ExpansionCommands,
): void {
  if (!nested) return
  const parentId = nearestAncestorForPath(
    layout.workspaceIds,
    layout.pathOfWorkspace,
    layout.virtualOfWorkspace,
    path,
    layout.virtualOfWorkspace(workspaceId),
  )
  if (parentId === undefined) return
  expansion.expandWorkspace(workspaceId)
  for (const id of [parentId, ...layout.nesting.ancestorsOf(parentId)]) {
    expansion.expandWorkspace(id)
  }
}

// ── 命令：搜索 ──

/** 搜索结果页与从结果里打开一条会话 */
interface SearchResults {
  /** 本次搜索的结果页 */
  searchResult: SessionSearchResult
  /** 从搜索结果打开一条会话，先把它的两层折叠展开并清掉查询 */
  openSearchResult: (match: SearchMatch) => void
}

/**
 * 搜索结果页
 *
 * 计算是纯的且输入都来自快照，因此跟着这些输入走 memo：流式期间每次活动都会重渲染整片区域，不缓存就要在每次活动重扫一遍全部会话
 */
function useSearchResults(
  props: WorkspaceGroupsProps,
  sources: RegionSources,
  snapshot: WorkspaceGroupsSnapshot,
  layout: RegionLayout,
  expansion: ExpansionCommands,
  search: SearchState,
  ui: RegionUiState,
  settling: ReadonlySet<string>,
): SearchResults {
  const { sessions, workspaces, archivedSessionIds, statusSnapshot } = sources
  const { searchResultLimit, openSession } = props

  const searchResult = useMemo(
    () =>
      searchSessions(
        sessions,
        workspaces,
        snapshot.byWorkspace,
        archivedSessionIds,
        search.normalized,
        searchResultLimit,
        statusSnapshot,
        settling,
      ),
    [
      sessions,
      workspaces,
      snapshot.byWorkspace,
      archivedSessionIds,
      search.normalized,
      searchResultLimit,
      statusSnapshot,
      settling,
    ],
  )

  /**
   * 打开之前先把这条会话所在的两层折叠打开并清掉搜索：结果行点下去的意图是「去看这条会话」
   * 而它可能正躺在收起的工作区或分组里，不展开就落在一个看不见的行上
   * 这正是官方 `revealSessionId` 承担的那段编排——官方在那里由组件订阅会话树自行展开
   * 本包把展开状态放在浏览器本地 store 里，因此在打开前直接写那几份记录
   *
   * 判据是「除非显式展开，否则写展开」而不是官方那套「只在显式为 false 时才写」
   * 官方默认「有孩子就展开」，缺席通常已经展开，本包对子工作区与会话分组的默认是折叠，缺席必须被补上
   *
   * 清掉查询还有一层意义：结果列表随即被常规列表取代，标记的那一行才真的存在
   */
  const openSearchResult = (match: SearchMatch): void => {
    const workspaceId = match.workspace?.id
    if (workspaceId === undefined) {
      // 无所属工作区的会话落在末尾的隐式「未分组」区段里，同样要先展开
      expansion.expandWorkspace(UNGROUPED_KEY)
    } else {
      // 工作区本身可能还躺在一个收起的工作区分组里，与外层两层一样要先展开，否则揭示的那一行落在看不见的地方
      const rootGroupId = layout.listing.groupOf.get(workspaceId) ?? ''
      if (rootGroupId !== '') expansion.expandVirtualWorkspace(rootGroupId)
      // 工作区自己可能是嵌在父工作区体内的子工作区，从根节点那一层起逐层展开它所有的祖先
      // 只展开它自己会让那一行落在收起的父工作区撑开体里，用户看不到它
      for (const id of [workspaceId, ...layout.nesting.ancestorsOf(workspaceId)]) {
        expansion.expandWorkspace(id)
      }
      if (match.group !== undefined) {
        expansion.expandGroup({ workspaceId, groupId: match.group.id })
      }
    }
    ui.setRevealSessionId(match.row.id)
    search.clear()
    openSession(match.row.id)
  }

  return { searchResult, openSearchResult }
}

// ── 命令：新增工作区 ──

/** 「添加工作区」入口与采纳之后的聚焦追问 */
interface WorkspaceAdoption {
  /** 解析出来的「添加工作区」入口，未被占用时缺省 */
  addWorkspace: AddWorkspaceActions | undefined
  /** 提交一次「是否聚焦到新工作区」，为真表示把视图聚焦过去 */
  commitFocusNew: (focus: boolean) => void
}

/**
 * 新工作区采纳之后的收尾，以及聚焦确认框的提交
 *
 * 采纳之后紧接着会在新工作区里开一个新会话并打开它，而聚焦把列表收窄到那一片
 * 新工作区落在被聚焦范围之外时那条会话行谁也看不到，因此先按 {@link adoptionVisibility} 判一次
 * 聚焦虚拟工作区时把它放进那个分组，它当场成为那一片的成员，聚焦真实工作区时没有能替用户做的写入，问一句要不要改换聚焦对象
 */
function useWorkspaceAdoption(
  props: WorkspaceGroupsProps,
  layout: RegionLayout,
  snapshot: WorkspaceGroupsSnapshot,
  ui: RegionUiState,
  expansion: ExpansionCommands,
  apply: (action: Promise<WorkspaceGroupsSnapshot>) => Promise<void>,
  flowOccupied: boolean,
): WorkspaceAdoption {
  // 普通函数而不是 `useCallback`：它的身份从没被观察过
  // 它只落到 `AddWorkspaceActions.onAdopted` 上，被 `AddWorkspaceControl` 在采纳成功后调一次
  // 那个组件不是 `memo`，也没有依赖数组，两个被 `memo` 包住的行组件都不收它，因此缓存它没有收益
  const onWorkspaceAdopted = (workspaceId: string, path: string, name: string): void => {
    const visibility = adoptionVisibility({
      focused: snapshot.picker.focused,
      entries: layout.pickerEntries,
      path,
      nestingEnabled: snapshot.nested,
      pathOf: layout.pathOfWorkspace,
    })
    if (visibility.kind === 'ask-focus') {
      ui.openOverlay({
        kind: 'focus-new',
        workspaceId,
        path,
        name,
        focusedLabel: visibility.focusedLabel,
      })
      return
    }
    if (visibility.kind === 'join-virtual') {
      // 分组归属是这一层本地的状态，因此必须收下宿主回的整份快照
      // 丢掉它会让新工作区落在一份过时的快照上，界面看起来像「加进去了但列表里没有」
      apply(props.moveWorkspace(workspaceId, visibility.groupId))
      // 用户可能把那个分组合起来过，显式写展开，否则新工作区落在收起的组里
      expansion.expandVirtualWorkspace(visibility.groupId)
      return
    }
    revealNewWorkspace(snapshot.nested, workspaceId, path, layout, expansion)
  }

  // 「添加工作区」延迟到渲染期解析，它要读官方 directoryFlow 洞的占用者
  // 而目录选择器插件的加载顺序不受本包约束，订阅占用情况让入口跟着占用者出现
  const addWorkspace = flowOccupied ? props.addWorkspace?.(onWorkspaceAdopted) : undefined

  /**
   * 提交一次「是否聚焦到新工作区」
   *
   * 选「聚焦」时先把新工作区与它的父工作区链展开，再改聚焦
   * 聚焦之后列表只列它自己，而它按路径有自己的父工作区、默认折叠
   * 不展开的话紧接着打开的新会话仍落在看不见的撑开体里
   * 选「取消」时什么都不做——用户已经知道那条会话不在视野内
   * @param focus - 为真表示把视图聚焦到新工作区
   */
  const commitFocusNew = (focus: boolean): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'focus-new') return
    ui.openOverlay(null)
    if (!focus) return
    revealNewWorkspace(snapshot.nested, draft.workspaceId, draft.path, layout, expansion)
    apply(props.focusEntry(workspaceAddress(draft.workspaceId)))
  }

  return { addWorkspace, commitFocusNew }
}

// ── 命令：建删改 ──

/** 分组与工作区的建删改，以及新会话的落位与归组 */
interface RegionGroupActions {
  archiveGroupAll: (workspaceId: string, groupId: string) => void
  commitGroupNameDraft: () => void
  commitGroupDelete: (archiveSessions: boolean) => void
  commitVirtualWorkspaceNameDraft: () => void
  commitVirtualWorkspaceDelete: () => void
  commitWorkspaceRename: () => void
  commitWorkspaceDelete: (archiveSessions: boolean) => void
  createSessionIn: (workspaceId: string, groupId: string) => void
  selectSessionGroup: (workspaceId: string, sessionId: string, id: string) => void
  /**
   * 把一个会话分组挪到同工作区的另一个分组之前
   *
   * `beforeGroupId` 为 undefined 表示挪到末尾
   */
  moveGroupBefore: (workspaceId: string, groupId: string, beforeGroupId: string | undefined) => void
  /** 写置顶段的手动顺序，空表表示清掉这一格 */
  setPinnedOrder: (order: readonly string[]) => void
}

/**
 * 分组与工作区的建删改
 *
 * 每个提交函数都从草稿状态里取值，写盘前先收起对话框，再让宿主回的整份快照接管界面
 * 工作区改名是唯一的例外：它走官方控制器，回的是工作区视图，因此不进 `apply`
 */
function useRegionGroupActions(
  props: WorkspaceGroupsProps,
  snapshot: WorkspaceGroupsSnapshot,
  ui: RegionUiState,
  expansion: ExpansionCommands,
  apply: (action: Promise<WorkspaceGroupsSnapshot>) => Promise<void>,
  beginPendingDelete: (input: PendingDeleteInput) => () => void,
  workspaces: readonly WorkspaceView[],
  sessions: SessionListState,
  archivedSessionIds: readonly string[],
): RegionGroupActions {
  const { createGroup, renameGroup, deleteGroup, moveSession, moveGroupBefore, moveWorkspace,
    createVirtualWorkspace, renameVirtualWorkspace, deleteVirtualWorkspace, forgetWorkspace,
    renameWorkspace, deleteWorkspace, focusEntry, startSession, setSegmentOrder,
    archiveWorkspaceSessions, archiveGroupSessions, notice, tWorkspace } = props
  /** 归档结果统一写入通知源，文案取官方 workspace 语言包 */
  const reportArchive = (outcome: Awaited<ReturnType<typeof archiveWorkspaceSessions>>): void => {
    notifyArchiveOutcome(notice, tWorkspace, outcome)
  }
  /** 组内仍存在且未归档的会话 id，归档时不把失效或已归档的 id 交给宿主 */
  const groupArchiveIds = (workspaceId: string, groupId: string): string[] => {
    const groups = snapshot.byWorkspace[workspaceId] ?? []
    const group = groups.find((each) => each.id === groupId)
    if (group === undefined) return []
    return archivableSessionIds(group.sessionIds, sessions, archivedSessionIds)
  }
  const archiveGroupAll = (workspaceId: string, groupId: string): void => {
    const ids = groupArchiveIds(workspaceId, groupId)
    if (ids.length === 0) return
    void archiveGroupSessions(ids).then(reportArchive)
  }
  /** 提交建组或改名，空名与取消都不写 */
  const commitGroupNameDraft = (): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'group-name') return
    const name = draft.value.trim()
    if (name === '') return
    ui.openOverlay(null)
    apply(
      draft.groupId === ''
        ? createGroup(draft.workspaceId, name)
        : renameGroup(draft.workspaceId, draft.groupId, name),
    )
  }

  const commitGroupDelete = (archiveSessions: boolean): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'group-delete') return
    const { workspaceId, groupId } = draft
    ui.openOverlay(null)
    if (archiveSessions) {
      const ids = groupArchiveIds(workspaceId, groupId)
      if (ids.length === 0) {
        void apply(deleteGroup(workspaceId, groupId))
        return
      }
      // 确认那一刻先把分组与组内会话一起隐去，归档与删除在后台完成；失败再恢复显示
      const clearPending = beginPendingDelete({
        kind: 'group',
        workspaceId,
        groupId,
        sessionIds: ids,
      })
      void archiveGroupSessions(ids).then(async (outcome) => {
        reportArchive(outcome)
        if (outcome.kind !== 'archived') {
          clearPending()
          return
        }
        await apply(deleteGroup(workspaceId, groupId))
        clearPending()
      }).catch((reason: unknown) => {
        clearPending()
        debugWarn('group delete failed', reason)
      })
      return
    }
    void apply(deleteGroup(workspaceId, groupId))
  }

  /**
   * 提交工作区分组的建组或改名，空名与取消都不写
   *
   * 新建时把草稿里指定的工作区一并放进去：入口就在那个工作区行上
   * 点完立刻看到它进了新分组，比「建完再把工作区拖进去」少一步，也不会出现「建完分组却不知道它在哪」的空档
   * 归属与建组分两次写，因此建组成功而归组失败时，会留下一个空分组——那是可恢复的状态，下次移入即可
   *
   * 勾了「切换到新工作区」时，建完之后再把视图聚焦到新分组上，新建的分组排在列表最末，当前视野多半看不到
   * 不切过去就等于「建了但不知道建到哪去了」
   * 新分组的 id 只能从宿主回的快照里取（它就是最后那一个），因此聚焦要接在它后面
   * 改动仍然全部由宿主回快照，客户端不自己拼下一步的状态
   */
  const commitVirtualWorkspaceNameDraft = (): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'virtual-workspace-name') return
    const name = draft.value.trim()
    if (name === '') return
    const { groupId, workspaceId } = draft
    const follow = draft.followFocus === true
    ui.openOverlay(null)
    if (groupId !== '') {
      apply(renameVirtualWorkspace(groupId, name))
      return
    }
    /** 建完（并可选地移入）之后，按需把视图聚焦到新分组 */
    const finish = async (next: WorkspaceGroupsSnapshot): Promise<WorkspaceGroupsSnapshot> => {
      // 新建的分组排在最末，宿主回的是整份快照，取它新增的那一个
      const created = next.workspaceGroups[next.workspaceGroups.length - 1]
      if (created === undefined) return next
      let after = next
      if (workspaceId !== undefined) after = await moveWorkspace(workspaceId, created.id)
      if (!follow) return after
      const address = virtualAddress(created.id)
      return focusEntry(address)
    }
    apply(createVirtualWorkspace(name).then(finish))
  }

  const commitVirtualWorkspaceDelete = (): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'virtual-workspace-delete') return
    ui.openOverlay(null)
    apply(deleteVirtualWorkspace(draft.groupId))
  }

  const commitWorkspaceRename = (): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'workspace-rename') return
    const name = draft.value.trim()
    if (name === '') return
    ui.openOverlay(null)
    // 不经过 `apply`，改名不动分组元数据，官方控制器返回的是工作区视图而不是分组快照
    // `apply` 因此只收「回整份快照」的改动。失败仍要留下痕迹
    void renameWorkspace(draft.workspaceId, name).catch((reason: unknown) => {
      debugWarn('workspace rename failed', { workspaceId: draft.workspaceId, reason })
    })
  }

  /**
 * 删除工作区
 *
 * 先删注册再清分组元数据：工作区没了，它名下的会话分组与根节点归属记录都再也不会被渲染
 * 留着就是读不到的记录
 * 反过来的话，清理成功而删工作区失败会把分组提前丢掉
 * 两处清理由既有的 `deleteGroup` / `forgetWorkspace` 承担，不新增宿主接口
 *
 * 每一步都回整份快照，取最后一步的那份即可，删工作区本身不动分组元数据
 * 因此最终状态就是最后一次清理的结果，没有分组可清时退回删工作区前的本地值
 *
 * 勾了同时归档时，确认那一刻先把工作区与它的会话一起隐去，再跑归档与删除；失败则恢复
 */
  const commitWorkspaceDelete = (archiveSessions: boolean): void => {
    const draft = ui.overlay
    if (draft?.kind !== 'workspace-delete') return
    const { workspaceId } = draft
    ui.openOverlay(null)
    const orphanGroups = snapshot.byWorkspace[workspaceId] ?? []
    const deleteAfterArchive = async (): Promise<void> => {
      await apply(
        deleteWorkspace(workspaceId).then(async () => {
          let next = await forgetWorkspace(workspaceId)
          for (const group of orphanGroups) next = await deleteGroup(workspaceId, group.id)
          return next
        }),
      )
    }
    if (archiveSessions) {
      const workspace = workspaces.find((item) => String(item.workspaceId) === workspaceId)
      const sessionIds = archivableSessionIds(
        workspace?.sessionIds ?? [],
        sessions,
        archivedSessionIds,
      )
      if (sessionIds.length === 0) {
        void deleteAfterArchive()
        return
      }
      // 与删除分组同样先隐去工作区及它的会话，写入成功后再撤掉隐藏
      const clearPending = beginPendingDelete({
        kind: 'workspace',
        workspaceId,
        sessionIds: [...(workspace?.sessionIds ?? [])].map(String),
      })
      void archiveWorkspaceSessions(workspaceId).then(async (outcome) => {
        reportArchive(outcome)
        if (outcome.kind !== 'archived') {
          clearPending()
          return
        }
        await deleteAfterArchive()
        clearPending()
      }).catch((reason: unknown) => {
        clearPending()
        debugWarn('workspace delete failed', reason)
      })
      return
    }
    // 先把这个工作区从根节点的归属里摘掉：干净的分组不该永久挂着一个已删除的 id
    void deleteAfterArchive()
  }

  /**
   * 在一个工作区里新建会话
   *
   * 官方在新建前展开工作区，否则新会话会落在折叠区里看不见，分组行的 `+` 同理要把分组一起展开
   *
   * 建好之后无条件把会话摆到本次创建指定的位置：`groupId` 为空串表示工作区行的 `+`，会话归入未归组区
   * 这一步不能只在指定了分组时做——官方会复用该工作区已有的空白会话，那条会话可能正留在某个分组里
   * 复用时不把它摘出来就会停在原分组
   *
   * 会话在新段里的位置由渲染侧的默认序决定，因此这里不带位次
   * @param groupId - 新会话要归入的分组，空串表示归入未归组区
   */
  const createSessionIn = (workspaceId: string, groupId: string): void => {
    expansion.expandWorkspace(workspaceId)
    // 展开而不是取反，分组本就展开时，切换会把它收起来，新会话反而看不见
    if (groupId !== '') expansion.expandGroup({ workspaceId, groupId })
    void startSession(workspaceId)
      .then((sessionId) => {
        // 被更晚的导航取代时没有会话要摆位置
        if (sessionId === undefined) return undefined
        return apply(moveSession(workspaceId, sessionId, groupId))
      })
      .catch(() => {
        // 建会话失败由会话控制器自己提示，这里不再弹一次，避免同一错误报两遍
      })
  }

  /**
   * 归组菜单选中项：取消分组，或移入 `group:<id>` 指名的分组
   *
   * 是 `useCallback` 而不是每次渲染新建：它会随归组上下文传到每一行
   * 行级 memo 按引用比对，每渲染新建一个会让整片列表的 memo 失效
   */
  const selectSessionGroup = useCallback(
    (workspaceId: string, sessionId: string, id: string): void => {
      if (id === 'ungroup') {
        apply(moveSession(workspaceId, sessionId, ''))
        return
      }
      if (id.startsWith('group:')) {
        apply(moveSession(workspaceId, sessionId, id.slice('group:'.length)))
      }
    },
    [apply, moveSession],
  )

  /**
   * 分组排序的落点提交
   *
   * `beforeGroupId` 由落点换算给出，`undefined` 表示挪到末尾
   *
   * 是 `useCallback` 而不是每次渲染新建：它会随排序接线传到每一个分组头
   * 而行级与头级的 memo 都按引用比对，每渲染新建一个会让整片分组的接线失效
   */
  const moveGroupOrdered = useCallback(
    (workspaceId: string, groupId: string, beforeGroupId: string | undefined): void => {
      apply(moveGroupBefore(workspaceId, groupId, beforeGroupId))
    },
    [apply, moveGroupBefore],
  )

  /**
   * 置顶段的手动顺序写回
   *
   * 段键只有置顶区这一格用得到，因此收在这里、不外露给调用方
   * 是 `useCallback`：它会随置顶行的拖拽计划到达每一行，行级 memo 按引用比对
   */
  const setPinnedOrder = useCallback(
    (order: readonly string[]): void => {
      apply(setSegmentOrder(PINNED_SLOT_KEY, order))
    },
    [apply, setSegmentOrder],
  )

  return {
    archiveGroupAll,
    commitGroupNameDraft,
    commitGroupDelete,
    commitVirtualWorkspaceNameDraft,
    commitVirtualWorkspaceDelete,
    commitWorkspaceRename,
    commitWorkspaceDelete,
    createSessionIn,
    selectSessionGroup,
    moveGroupBefore: moveGroupOrdered,
    setPinnedOrder,
  }
}

// ── 命令：归组与嵌套 ──

/** 工作区分组的移动与嵌套开关 */
interface RegionNestActions {
  startVirtualWorkspaceCreate: () => void
  selectVirtualWorkspace: (workspaceId: string, id: string) => void
  selectParentGroup: (workspaceId: string, id: string) => void
  requestNestedToggle: () => void
  commitNestedOff: () => void
  /**
   * 把一个工作区分组挪到根节点的另一个分组之前
   *
   * `beforeGroupId` 为 undefined 表示挪到末尾
   */
  moveVirtualWorkspaceBefore: (groupId: string, beforeGroupId: string | undefined) => void
  /** 把一个工作区移入 / 移出虚拟工作区分组，空串表示移出到根节点 */
  moveWorkspaceToGroup: (workspaceId: string, groupId: string) => void
  /**
   * 把一个工作区挪到注册表里的另一个工作区之前
   *
   * 工作区类段落的顺序唯一来自注册表序，改归属是 {@link RegionNestActions.moveWorkspaceToGroup} 的事
   */
  moveWorkspaceInOrder: (workspaceId: string, beforeWorkspaceId: string | undefined) => void
  /** 把一个工作区连同它名下的子工作区放进某个祖先工作区的会话分组 */
  nestWorkspaceInto: (workspaceId: string, parentId: string, groupId: string) => void
  /** 解除一个工作区的嵌套归属 */
  unnestWorkspace: (workspaceId: string) => void
}

/**
 * 工作区归组与子工作区嵌套
 *
 * 三者改的都是同一份落盘归属：工作区放进哪个工作区分组、放进哪个祖先的会话分组、整块开关
 * 因此共用一份布局读数，写入一律经 `apply` 收宿主回的整份快照
 */
function useRegionNestActions(
  props: WorkspaceGroupsProps,
  snapshot: WorkspaceGroupsSnapshot,
  layout: RegionLayout,
  ui: RegionUiState,
  apply: (action: Promise<WorkspaceGroupsSnapshot>) => Promise<void>,
): RegionNestActions {
  const { moveWorkspace, insertWorkspaceBefore, moveVirtualWorkspaceBefore,
    nestWorkspaces, unnestWorkspaces, setNested } = props

  /**
   * header 入口：新建一个工作区分组
   *
   * 入口在区域顶部、与具体工作区无关，因此建出的是空分组（新分组会渲染在列表最前，用户随即能往里移工作区）
   * 工作区行菜单里那个同名项则把「建组 + 移入当前工作区」压成一步，两者是同一动作的两种入口，不是两套实现
   *
   * 是 `useCallback` 而不是每次渲染新建，它随 inject 结果传给 header，每渲染新建一份会让 header 每帧都判定为变过
   */
  const startVirtualWorkspaceCreate = useCallback(() => {
    ui.openOverlay({ kind: 'virtual-workspace-name', groupId: '', value: '' })
  }, [ui.openOverlay])

  /**
   * 工作区行「移动到…」子菜单与「移出工作区分组」一级项的选中项
   *
   * 三个分支：新建一个分组并把该工作区放进去、移出当前分组
   * 或移入 `vw:<id>` 指名的分组。与 `selectSessionGroup` 一样是 `useCallback`
   * 它会随菜单上下文传到每一行，行级 memo 按引用比对
   */
  const selectVirtualWorkspace = useCallback(
    (workspaceId: string, id: string): void => {
      if (id === VIRTUAL_WORKSPACE_ITEM.create) {
        ui.openOverlay({ kind: 'virtual-workspace-name', groupId: '', workspaceId, value: '' })
        return
      }
      if (id === VIRTUAL_WORKSPACE_ITEM.ungroup) {
        apply(moveWorkspace(workspaceId, ''))
        return
      }
      if (id.startsWith(VIRTUAL_WORKSPACE_PREFIX)) {
        apply(moveWorkspace(workspaceId, id.slice(VIRTUAL_WORKSPACE_PREFIX.length)))
      }
    },
    [apply, moveWorkspace, ui.openOverlay],
  )

  /**
   * 取一个工作区名下「已经放进某个分组」的后代
   *
   * 未放进任何分组的后代由路径推导自动跟随父工作区的位置，因此不需要改写归属
   * 已经放进某个分组的要跟着父工作区一起换组，否则它们会在分组边界上脱离父工作区的层级
   */
  const groupedDescendantsOf = (workspaceId: string): string[] =>
    descendantsOf(
      layout.workspaceIds,
      layout.pathOfWorkspace,
      layout.virtualOfWorkspace,
      workspaceId,
    ).filter((candidate) => layout.nesting.bindingOf(candidate) !== undefined)

  /**
   * 把一个工作区（连同它名下的子工作区）挪到另一处
   *
   * 目的地由调用方指名：换一个虚拟分组、进某个会话分组、或两件一起做
   * 要走哪几笔由 {@link planWorkspaceMove} 按来源与目的地的差算，这里只按它给的名单依次写
   *
   * 会话分组那一笔排在虚拟分组之后：一条归属只在父子两边同处一个虚拟分组时才生效
   * 顺序反过来会先落一条无效归属再改它，中间那一段窗口里界面读作「进了分组但没进分组」
   *
   * 会话语义上「进某个分组」也必然意味着「进那一片」，因此拖动与菜单两个入口走的是同一条路
   *
   * 每一步都要走 `apply`，它把宿主回的整份快照写进本地状态
   * 直接 `void nestWorkspaces(...)` 会把那次写入的结果丢掉，界面因此停在旧快照上
   * 归属其实已经落盘，看起来却像「移入没有生效」
   *
   * 中途失败时会留下「虚拟分组已改、会话分组还没写」的状态——那是可恢复的，下次再移一次即可，不必为此加补偿事务
   * @param workspaceId - 被挪动的工作区
   * @param target - 目的地
   */
  const moveWorkspaceTo = useCallback(
    (workspaceId: string, target: WorkspaceMoveTarget): void => {
      // 整块子树跟着走：已经放进别处分组的后代留在原地会让层级在分组边界上断开
      // 未放进任何分组的那些由路径推导自动跟随，不必写
      const followers = groupedDescendantsOf(workspaceId)
      const plan = planWorkspaceMove({
        workspaceId,
        target,
        followers,
        scopeOf: layout.virtualOfWorkspace,
        bindingOf: (id) => layout.nesting.bindingOf(id),
      })
      // 每一笔都回一份整快照，最后交出去的是最后一笔的那一份
      // 丢掉中间结果再拿闭包里那份旧快照去替换状态，界面会停在改动之前
      // 写入其实已经落盘，看起来却像「拖了没反应」
      const run = async (): Promise<WorkspaceGroupsSnapshot> => {
        let next = snapshot
        for (const entry of plan.reslotted) {
          next = await moveWorkspace(entry.workspaceId, entry.scope)
        }
        if (plan.unnested.length > 0) next = await unnestWorkspaces(plan.unnested)
        const nest = target.nest
        if (plan.nested.length > 0 && nest !== undefined) {
          next = await nestWorkspaces(plan.nested, nest.workspaceId, nest.groupId)
        }
        return next
      }
      apply(run())
    },
    [
      apply,
      moveWorkspace,
      nestWorkspaces,
      unnestWorkspaces,
      layout.virtualOfWorkspace,
      layout.nesting,
      layout.workspaceIds,
      layout.pathOfWorkspace,
    ],
  )

  /**
   * 把一个工作区放进某个祖先工作区的会话分组
   *
   * 父工作区由调用方指名，不是自动取最近祖先，放进谁的分组谁就是父工作区
   */
  const nestWorkspaceInto = useCallback(
    (workspaceId: string, parentId: string, groupId: string): void => {
      moveWorkspaceTo(workspaceId, {
        scope: layout.virtualOfWorkspace(parentId),
        nest: { workspaceId: parentId, groupId },
      })
    },
    [moveWorkspaceTo, layout.virtualOfWorkspace],
  )

  /**
   * 菜单里「移动到分组…」子菜单的选中项
   *
   * 两个分支：移出当前分组，或移入 `pg:<父工作区>:<分组>` 指名的分组
   * 与 {@link nestWorkspaceInto} 落到同一件事上——拖拽入组与菜单入组是同一条写入，只是锚点来源不同
   */
  const selectParentGroup = useCallback(
    (workspaceId: string, id: string): void => {
      if (id === PARENT_GROUP_ITEM.ungroup) {
        apply(unnestWorkspaces([workspaceId]))
        return
      }
      const target = parseParentGroupId(id)
      if (target === undefined) return
      nestWorkspaceInto(workspaceId, target.parentId, target.groupId)
    },
    [apply, unnestWorkspaces, nestWorkspaceInto],
  )

  /**
   * 拖拽移出：解除一个工作区的嵌套归属，它退回按 cwd 路径推导的位置
   */
  const unnestWorkspace = useCallback(
    (workspaceId: string): void => {
      apply(unnestWorkspaces([workspaceId]))
    },
    [apply, unnestWorkspaces],
  )

  /**
   * 拖拽移入 / 移出虚拟工作区分组
   *
   * 与菜单里那条入口落到同一个宿主方法上：拖到分组上读作移入，拖到根节点那一片读作移出
   * 空串在宿主那一侧表示移出，与菜单里「移出工作区分组」交出的是同一个值
   */
  const moveWorkspaceToGroup = useCallback(
    (workspaceId: string, groupId: string): void => {
      moveWorkspaceTo(workspaceId, { scope: groupId })
    },
    [moveWorkspaceTo],
  )

  /**
   * 拖拽换位：写官方注册表序，组内、同层子工作区与根节点平铺段共用这一格
   *
   * 官方 `insertBefore` 自带乐观更新与对账，不回快照，因此不走 `apply`
   */
  const moveWorkspaceInOrder = useCallback(
    (workspaceId: string, beforeWorkspaceId: string | undefined): void => {
      void insertWorkspaceBefore(workspaceId, beforeWorkspaceId)
    },
    [insertWorkspaceBefore],
  )

  /**
   * 视图选项里的嵌套开关
   *
   * 开启直接写，关闭只在真的会把某个子工作区解除嵌套时才过二次确认，并把那批工作区逐个列出来
   * 没有任何子工作区归组时关掉它只影响按路径推导的展示层级，当场生效即可
   * 这一层是「用户点了一下」与「真的写盘」之间的分派，真正的写入在 {@link commitNestedOff}
   *
   * 确认框只列放进某个分组的那些，未放进分组的子工作区本来就只是按路径推导出来的展示层级
   * 开关一关它们自然回落到根节点，开关一开又回来，不需要也不该被写进确认范围
   */
  const requestNestedToggle = (): void => {
    if (!snapshot.nested) {
      apply(setNested(true))
      return
    }
    if (layout.groupedChildLabels.length === 0) {
      apply(setNested(false))
      return
    }
    ui.openOverlay({ kind: 'nested-off' })
  }

  /** 关闭嵌套，宿主会把全部落盘的归属一并清空，因此这里只需把开关写下去 */
  const commitNestedOff = (): void => {
    ui.openOverlay(null)
    apply(setNested(false))
  }

  /**
   * 根节点分组排序的落点提交
   *
   * 同 {@link RegionGroupActions.moveGroupBefore} 的取舍，这一份作用于根节点那一层
   */
  const moveVirtualWorkspaceOrdered = useCallback(
    (groupId: string, beforeGroupId: string | undefined): void => {
      apply(moveVirtualWorkspaceBefore(groupId, beforeGroupId))
    },
    [apply, moveVirtualWorkspaceBefore],
  )

  return {
    startVirtualWorkspaceCreate,
    selectVirtualWorkspace,
    selectParentGroup,
    requestNestedToggle,
    commitNestedOff,
    moveVirtualWorkspaceBefore: moveVirtualWorkspaceOrdered,
    moveWorkspaceToGroup,
    moveWorkspaceInOrder,
    nestWorkspaceInto,
    unnestWorkspace,
  }
}

// ── 命令：选择器面板 ──

/** 选择器面板的选中、置顶与行尾两项操作 */
interface RegionPickerActions {
  selectFocus: (address: RootEntryAddress) => void
  selectPinned: (address: RootEntryAddress) => void
  renamePickerEntry: (entry: PickerEntry) => void
  deletePickerEntry: (entry: PickerEntry) => void
}

/**
 * 选择器面板上的四项操作
 *
 * 聚焦要落盘并收起面板
 * 置顶保持面板打开（用户多半还有下一项要置顶），改名与删除把面板收起，交回既有的对话框
 */
function useRegionPickerActions(
  props: WorkspaceGroupsProps,
  snapshot: WorkspaceGroupsSnapshot,
  ui: RegionUiState,
  apply: (action: Promise<WorkspaceGroupsSnapshot>) => Promise<void>,
): RegionPickerActions {
  const { focusEntry, togglePinned } = props

  /**
   * 菜单选中一个条目，聚焦它
   *
   * 聚焦要落盘（它是最近使用的记录源），因此走 `apply` 收宿主回的整份快照
   * 菜单随即收起——它的作用就是把用户送到那一片内容上，留着只会挡住刚聚焦的列表
   */
  const selectFocus = (address: RootEntryAddress): void => {
    ui.setPickerOpen(false)
    if (sameAddress(address, snapshot.picker.focused)) return
    apply(focusEntry(address))
  }

  /** 菜单行尾的置顶按钮：切换该条目的置顶，菜单保持打开 */
  const selectPinned = (address: RootEntryAddress): void => {
    apply(togglePinned(address))
  }

  /**
   * 菜单某一行「重命名」：按条目类别转到既有的两个改名对话框
   *
   * 不新造对话框也不新造宿主接口，工作区分组与工作区各自已经有一条改名路径：
   * 分组走本包的 `renameVirtualWorkspace`，工作区走官方控制器
   * 菜单只是把它们的入口搬到手边。菜单随即收起，接下来是对话框，它不该被面板压住
   */
  const renamePickerEntry = (entry: PickerEntry): void => {
    ui.setPickerOpen(false)
    if (entry.kind === 'virtual') {
      ui.openOverlay({
        kind: 'virtual-workspace-name',
        groupId: entry.id,
        value: entry.label,
      })
      return
    }
    ui.openOverlay({ kind: 'workspace-rename', workspaceId: entry.id, value: entry.label })
  }

  /**
   * 菜单某一行「删除」：与行内 `...` 菜单走同一个确认框
   *
   * 确认框的对象按条目类别取，删除动作本身仍是既有的那两个提交函数，因此两条入口下「删掉什么」的语义不会漂移
   */
  const deletePickerEntry = (entry: PickerEntry): void => {
    ui.setPickerOpen(false)
    if (entry.kind === 'virtual') {
      ui.openOverlay({ kind: 'virtual-workspace-delete', groupId: entry.id, label: entry.label })
      return
    }
    ui.openOverlay({ kind: 'workspace-delete', workspaceId: entry.id, label: entry.label })
  }

  return { selectFocus, selectPinned, renamePickerEntry, deletePickerEntry }
}

// ── 容器 ──

export function WorkspaceGroupsRegion(props: WorkspaceGroupsProps): ReactElement | null {
  const { wide, expandSidebar, openSession, searchResultLimit, t } = props
  const { notice, copyId } = props

  const sources = useRegionSources(props)
  const { labels, workspaces: allWorkspaces, archivedSessionIds: storedArchivedSessionIds, pinnedSessionIds,
    sessions, statusSnapshot, home, official } = sources

  const standardHooks = useStandardHooks(props)
  const localViewOptions = useLocalViewOptionsValue(props)
  const { mode: viewMode, indicator, pinnedOptions } = localViewOptions
  const { snapshot: storedSnapshot, apply } = useSnapshotFeed(props.loadGroups, props.onReady)

  /**
   * 正在进行的删除
   *
   * 勾了「同时归档会话」时后台要逐条归档再删对象
   * 确认那一刻起这部分会话与对象就先从界面隐去
   * 写入完成或失败后由各自的操作撤掉这一层隐藏
   */
  const [pendingDeletes, setPendingDeletes] = useState<readonly PendingDelete[]>([])
  const pendingKey = useRef(0)
  const beginPendingDelete = useCallback((input: PendingDeleteInput): () => void => {
    pendingKey.current += 1
    const key = pendingKey.current
    setPendingDeletes((current) => [...current, { ...input, key }])
    let cleared = false
    return () => {
      if (cleared) return
      cleared = true
      setPendingDeletes((current) => current.filter((entry) => entry.key !== key))
    }
  }, [])
  const pendingSessionIds = useMemo(
    () => pendingHiddenSessionIds(pendingDeletes),
    [pendingDeletes],
  )
  const pendingWorkspaceIds = useMemo(
    () => pendingHiddenWorkspaceIds(pendingDeletes),
    [pendingDeletes],
  )
  const archivedSessionIds = useMemo(
    () => withHiddenSessionIds(storedArchivedSessionIds, pendingSessionIds),
    [storedArchivedSessionIds, pendingSessionIds],
  )
  const workspaces = useMemo(
    () =>
      pendingWorkspaceIds.size === 0
        ? allWorkspaces
        : allWorkspaces.filter((workspace) => !pendingWorkspaceIds.has(String(workspace.workspaceId))),
    [allWorkspaces, pendingWorkspaceIds],
  )
  const snapshot = useMemo(
    () => hidePendingGroups(storedSnapshot, pendingDeletes),
    [storedSnapshot, pendingDeletes],
  )
  const layout = useRegionLayout(workspaces, snapshot, labels)

  /**
   * 已归组、但所属工作区还没认领的会话
   *
   * 宿主分叉时先建会话、后挂工作区，中间的这段时间它们既不属于任何工作区，又立刻就会有归属
   * 画进末尾的未分组桶就是一闪，因此这一层把它们摘出来，渲染与搜索都跳过
   */
  const settling = useMemo(() => {
    const grouped = new Set<string>()
    for (const groups of Object.values(snapshot.byWorkspace)) {
      for (const group of groups) {
        for (const id of group.sessionIds) grouped.add(String(id))
      }
    }
    return settlingSessionIds(grouped, workspaces, sessions)
  }, [snapshot.byWorkspace, workspaces, sessions])
  const expansion = useExpansionValue(props, layout.nesting)
  const ui = useRegionUiState()

  /**
   * 列表就绪时摘掉工作区层里已经失效的键
   *
   * 守卫不能省：`pending` 期间 `items` 是空的，据它清理会把用户的全部工作区展开记录清光
   * 官方那条 `workspacePhase !== 'ready'` 防的就是这个
   *
   * 会话分组与工作区分组两层不在这里清：它们没有对应的就绪信号（`SnapshotFeed` 初值与拉取失败降级值是同一份空快照形状）
   * 而失效的键只是几十字节的垃圾，用户永远看不到——键不再对应任何渲染对象
   * 判错方向的代价却是丢掉用户记录且不可逆，因此留待「快照带上成功标记」那块单独做
   */
  const { phase: workspacePhase } = sources
  useEffect(() => {
    if (workspacePhase !== 'ready') return
    expansion.retainWorkspaceKeys(['', ...layout.workspaceIds])
  }, [workspacePhase, expansion.retainWorkspaceKeys, layout.workspaceIds])

  // 搜索状态留在这里而不是 header 内部，窄栏入口要触发宽栏输入框的聚焦
  // 这一跨形态的联动需要一个共同宿主
  const search = useSearch(wide, expandSidebar)
  const currentSessionId =
    props.usePanelInfo !== undefined && props.usePanelInfo((info) => info.activePanelId !== null)
      ? undefined
      : currentRowSessionId(sessions)

  // 行尾相对时间的基准时刻。官方在渲染时直接取 Date.now()（没有任何 ticker）
  // 这里取同一做法：时间文案的精度是分钟级，跟着别的重渲染刷新足够
  const now = Date.now()

  const { searchResult, openSearchResult } = useSearchResults(
    props,
    { ...sources, workspaces, archivedSessionIds },
    snapshot,
    layout,
    expansion.commands,
    search,
    ui,
    settling,
  )
  const { addWorkspace, commitFocusNew } = useWorkspaceAdoption(
    props, layout, snapshot, ui, expansion.commands, apply, sources.flowOccupied,
  )
  const groupActions = useRegionGroupActions(
    props,
    snapshot,
    ui,
    expansion.commands,
    apply,
    beginPendingDelete,
    workspaces,
    sessions,
    archivedSessionIds,
  )
  const nestActions = useRegionNestActions(props, snapshot, layout, ui, apply)
  const pickerActions = useRegionPickerActions(props, snapshot, ui, apply)

  // 量出区域右缘到窗口右缘的距离，据此决定悬停卡片是否要翻向左侧
  // 对照模式下区域挂右侧栏、贴着窗口右缘，官方卡片固定向右展开会开到屏幕外
  const flipRef = useFlipMarker()

  /**
   * 区域根节点，交给拖拽机制当范围
   *
   * 两种引用形状在这里合流：`useFlipMarker` 按节点变化重跑量测，因此只收回调
   * 手势层要的是随时可读的当前节点，因此是 `RefObject`
   */
  const dndRegion = useRef<HTMLElement | null>(null)
  const attachRoot = useCallback(
    (node: HTMLElement | null) => {
      dndRegion.current = node
      flipRef(node)
    },
    [flipRef],
  )

  // 文案表与翻译函数合成一个稳定的 value：行级 memo 按引用比对 props，每次渲染新建会让每一行都判定为变过
  const locale: RegionLocale = useMemo(() => ({ t, labels }), [t, labels])

  /**
   * 一个工作区名下的会话行
   *
   * 缓存的是投影结果，行对象本身由 `toSessionRow` 按摘要缓存，这里省下的是遍历与分桶
   * 身份还牵着下游：它经 `rowsOf` 进行序列的依赖列，每渲染新建一份会让序列每渲染重算一次
   */
  const rowsByWorkspace = useMemo(
    () => groupSessionsByWorkspace(sessions, workspaces, archivedSessionIds, statusSnapshot),
    [sessions, workspaces, archivedSessionIds, statusSnapshot],
  )

  // 不属于任何工作区的会话，只有存在时才渲染末尾的「未分组」区段
  // 聚焦时整段不出现（`focusedLayout` 只交出被聚焦的那一片），因此这里也不必为它留位
  // 就地置顶在下面按名次表处理，这里先取列表原序
  const strayRows = useMemo(
    () => straySessions(sessions, workspaces, archivedSessionIds, statusSnapshot, settling),
    [sessions, workspaces, archivedSessionIds, statusSnapshot, settling],
  )
  const searching = search.normalized !== ''

  /**
   * 会话 id -> 它所属的工作区 id，无所属的会话不在其中
   *
   * 平铺列表按聚焦范围过滤时要用它：只有归属能回答「这一行属于哪一片内容」
   * 索引一次建好，逐行去各工作区的名单里找会退化成与工作区数平方成正比
   */
  const workspaceOfSession = useMemo((): ReadonlyMap<string, string> => {
    const index = new Map<string, string>()
    for (const [workspaceId, rows] of rowsByWorkspace) {
      for (const row of rows) index.set(row.id, workspaceId)
    }
    return index
  }, [rowsByWorkspace])

  /**
   * 置顶区里的行
   *
   * 顺序取官方集合与置顶段顺序位合成后的结果，只滤掉不可见的那些
   * 两种溢出给法与就地置顶的名次表都从这一份派生，不各算一遍
   */
  const pinned = useMemo(
    () =>
      reconcilePinned(
        snapshot.orderSlots[PINNED_SLOT_KEY],
        pinnedEntries(
          pinnedSessionIds,
          sessions,
          archivedSessionIds,
          workspaceOfSession,
          currentSessionId,
          statusSnapshot,
        ),
      ),
    [
      snapshot.orderSlots,
      pinnedSessionIds,
      sessions,
      archivedSessionIds,
      workspaceOfSession,
      currentSessionId,
      statusSnapshot,
    ],
  )

  /** 置顶集合的原始 id 表，行上的图钉按钮据此判断自己那一格是否已置顶 */
  const pinnedIds = useMemo(
    () => new Set(pinnedSessionIds.map(String)),
    [pinnedSessionIds],
  )

  /**
   * 就地置顶用的名次表
   *
   * `pinnedOptions.scope === 'inline'` 时才交出它，否则是一张空表
   * 空表下比较器与不置顶时同序，三种段落因此共用同一个比较器
   * 名次取置顶区那一份渲染序里的位置，两个表面因此读同一份顺序
   */
  const pinRanksByScope = useMemo(
    () => (pinnedOptions.scope === 'inline' ? pinRanks(pinned) : NO_PINS),
    [pinnedOptions.scope, pinned],
  )

  /**
   * 置顶段全量顺序的最新一份，供拖拽计划的构造器读取
   *
   * 置顶顺序每次渲染都是新数组，放进依赖列会让构造器每渲染换一次引用
   * 构造器在 `dragstart` 当刻读它，依赖列只留真正稳定的那一格
   * 与会话分组、工作区分组两处的排序接线同一取舍
   */
  const dragPinnedOrder = useRef<readonly string[]>([])
  dragPinnedOrder.current = pinned.map((entry) => entry.id)

  /**
   * 拖起一条置顶行时的计划
   *
   * 置顶段与组内段共用同一套 `rows` 档换算
   * 落点由最近的那一行算前后半，换算在构造那一刻绑定的整段顺序上做，被裁在可见高度之外的行因此不动
   *
   * 提交写的是整份换算结果，而不是只交一个锚点
   * 宿主手里的官方集合没有算上顺序位，只交锚点会让接管那一次与用户看见的顺序不一致
   *
   * 是 `useCallback` 而不是每次渲染新建：它会随行级 memo 的比对走，每渲染新建一个会让整片置顶行重渲染
   */
  const buildPinnedDragPlan = useCallback(
    (sessionId: string) =>
      stretchDragPlan({
        source: { kind: 'session', id: sessionId },
        zoneKey: PINNED_KEY,
        // 顺序取这一份渲染序：它是顺序位与官方集合合成后的结果，接管因此零跳变
        order: dragPinnedOrder.current,
        movingId: sessionId,
        commit: (order) => groupActions.setPinnedOrder(order),
      }),
    [groupActions.setPinnedOrder],
  )

  /**
   * 清掉置顶段的手动顺序
   *
   * 空表即整格删除，置顶区因此回到官方集合序，面板尾部那条动作只在这一格非空时露面
   * 与拖拽走同一个写入方法，清空与接管不会各写一套
   */
  const restorePinnedOrder = useCallback(
    () => groupActions.setPinnedOrder([]),
    [groupActions.setPinnedOrder],
  )

  /** 置顶段是否真有手动顺序，空表与缺格同义，两者都不构成「可以恢复」 */
  const pinnedReorderable = (snapshot.orderSlots[PINNED_SLOT_KEY]?.length ?? 0) > 0

  /**
   * 会话折叠的输入：始终展示并占额度的行 id
   *
   * 就地置顶档下是那批置顶行，「仅置顶区」档下是空集，那时置顶行在分段内按普通行折叠
   * 档位只在这里判一次，下发的因此是一份单义名单：拿到空集就是「没有这类行」，不必再回头分辨档位
   * 名次收掉、只留成员关系：折叠用不到次序，而名次表的空还兼着「不在该档」那层含义
   */
  const alwaysVisibleSessionIds = useMemo(
    () => new Set(pinRanksByScope.keys()),
    [pinRanksByScope],
  )

  /**
   * 末尾「未分组」区段的行
   *
   * 这一段的成员不属于任何工作区
   * 只把已置顶的行提到最前，其余维持会话列表原序
   */
  const stray = useMemo(
    () => frontPinnedRows(strayRows, pinRanksByScope),
    [strayRows, pinRanksByScope],
  )

  /**
   * 是否还能新增置顶
   *
   * 官方 pin 集合没有上限参数，本包无法让宿主拒绝写入，因此上限只表现为达到后把置顶入口置为禁用态
   * 调低上限不会取消已有的置顶，它只拦新增
   */
  const canPin = pinnedSessionIds.length < snapshot.pinnedLimit

  /**
   * 取消置顶之后要接续的动作，按被取消的那条会话现算
   *
   * 存这一格而不是直接闭包进 `toggleSessionPin`：后者要交给每一行，身份必须稳定
   * 而它依赖当前会话与置顶集合，两者都会变，每次渲染重写一次、回调从它取当次的值
   */
  const nextAfterUnpinRef = useRef<(sessionId: string) => (() => void) | undefined>(() => undefined)
  nextAfterUnpinRef.current = (removedId: string): (() => void) | undefined => {
    // 只有取消的正是当前打开的那一条时才接续，否则用户在看别处，替他换会话是打断
    if (removedId !== currentSessionId) return undefined
    // 顺序按取消之后的集合算，不能用取消前的快照取相邻项
    // 与置顶区读同一份顺序位：取消置顶后接着打开的那一条，就是界面上紧接着上来的那一条
    const nextIds = pinnedSessionIds.map(String).filter((id) => id !== removedId)
    const next = reconcilePinned(
      snapshot.orderSlots[PINNED_SLOT_KEY],
      pinnedEntries(
        nextIds,
        sessions,
        archivedSessionIds,
        workspaceOfSession,
        currentSessionId,
        statusSnapshot,
      ),
    )[0]
    if (next !== undefined) return () => openSession(next.id)
    // 一条不剩：把聚焦切回「全部」，并保持当前会话的打开状态（不导航、不关闭）
    return () => {
      void props.focusEntry(ALL_ENTRIES)
    }
  }

  /**
   * 切换一条会话的置顶
   *
   * 上限只拦新增，已置顶的照常可以取消
   * 取消的正是当前打开的会话时，接着打开下一条，一条不剩则把聚焦切回「全部」
   */
  const toggleSessionPin = useCallback(
    (sessionId: string) => {
      const unpinning = pinnedIds.has(sessionId)
      if (!unpinning && !canPin) return
      const followUp = unpinning ? nextAfterUnpinRef.current(sessionId) : undefined
      void props
        .setSessionPinned(sessionId, !unpinning)
        .then(() => followUp?.())
        .catch((reason: unknown) => {
          debugWarn('pin change failed', { sessionId, unpinning, reason })
        })
    },
    [pinnedIds, canPin, props.setSessionPinned],
  )

  /**
   * 平铺列表的行
   *
   * 成员集合与工作区归属无关，因此「未分组」桶里的会话也在其中，且顺序与分组视图共用一套
   * 聚焦时按归属收窄，聚焦工作区分组取的是归属全集而不是分组视图那份渲染层级
   */
  const flatRows =
    viewMode !== 'flat'
      ? EMPTY_ROWS
      : flatRowsInFocus(
          flatSessionRows(sessions, archivedSessionIds, statusSnapshot),
          workspaceOfSession,
          focusedWorkspaceIds(layout.listing, layout.resolvedFocus?.address ?? ALL_ENTRIES),
        ).sort((a, b) => compareSessionRowsWithPins(pinRanksByScope, a, b))

  /**
   * 会话行排序的比较器
   *
   * 身份要稳定：它既进序列的依赖列，又经 `scope` 下发给每个行组件的归组上下文
   * 每渲染新建一份会让序列每渲染重算一次、整片列表的行级 memo 一起失效
   */
  const compareRows = useCallback(
    (a: SessionRow, b: SessionRow) => compareSessionRowsWithPins(pinRanksByScope, a, b),
    [pinRanksByScope],
  )

  const rowsOf = useCallback(
    (workspaceId: string) => rowsByWorkspace.get(workspaceId) ?? EMPTY_SESSION_ROWS,
    [rowsByWorkspace],
  )
  const groupsOf = useCallback(
    (workspaceId: string) => snapshot.byWorkspace[workspaceId] ?? EMPTY_GROUPS,
    [snapshot.byWorkspace],
  )
  // 展开态是这一层的内存记录：写入换一份新记录，读入口因此跟着它走
  const isScopeExpanded = useCallback(
    (ref: SessionScopeRef) => ui.sessionScopes[sessionScopeKey(ref)] === true,
    [ui.sessionScopes],
  )

  /**
   * 整片区域的行序列
   *
   * 由这一层算一次，渲染与拖拽都读它：前者按行画，后者按行装配查询索引
   * 布局是输入而不是被重算——这一层只决定「按什么顺序、露不露面」
   */
  const outline = useOutline({
    // 聚焦已由这一层裁过：序列与列表因此列的是同一批工作区，拖拽的落点范围也由它界定
    workspaceIds: layout.workspaceIds,
    virtualGroups: snapshot.workspaceGroups ?? [],
    rowsOf,
    groupsOf,
    nesting: layout.nesting,
    // 解析过的地址：记录比列表活得久，指向已消失对象时当作没有聚焦
    focused: layout.resolvedFocus?.address ?? ALL_ENTRIES,
    isScopeExpanded,
    alwaysVisibleSessionIds,
    now,
    stray,
    compareRows,
  })

  /**
   * 序列上的查询表：容器归属、同层兄弟与拖拽认的祖先
   *
   * 它不引入任何新位置：每一项都能在行上直接读到，因此拖拽的落点范围恒等于渲染范围
   * cwd 只在「可能挪到哪儿」那一步用到，那是路径事实，不在这条序列上
   */
  const index = useMemo(
    () =>
      indexOutline(outline.rows, {
        pathOf: (workspaceId: string) => layout.workspaceById.get(workspaceId)?.path,
      }),
    [outline.rows, layout.workspaceById],
  )
  const session: SessionRowScope = {
    currentSessionId,
    official,
    statusSnapshot,
    now,
    home,
    // 注册表与服务都在 inject 面里延迟解析：它们的服务可能晚于本包加载
    registry: props.menuRegistry(),
    menuIcon: props.menuIcon,
    rowSlots: props.rowSlots(),
    standardHooks,
    useSessionAccess: props.useSessionAccess,
    revealSessionId: ui.revealSessionId,
    acknowledgeReveal: ui.acknowledgeReveal,
    openSession,
    pinnedSessionIds: pinnedIds,
    canPin,
    onTogglePin: toggleSessionPin,
    copyId,
    forkFollowsSourceGroup: snapshot.forkFollowsSourceGroup,
  }
  // 列表侧收的是「编辑哪个对象」，浮层的形状因此不出这一层
  const edits: RegionListEdits = {
    onNewGroup: (workspaceId) =>
      ui.openOverlay({ kind: 'group-name', workspaceId, groupId: '', value: '' }),
    onRenameWorkspace: (workspaceId, title) =>
      ui.openOverlay({ kind: 'workspace-rename', workspaceId, value: title }),
    onDeleteWorkspace: (workspaceId, label) =>
      ui.openOverlay({ kind: 'workspace-delete', workspaceId, label }),
    onRenameGroup: (workspaceId, groupId, label) =>
      ui.openOverlay({ kind: 'group-name', workspaceId, groupId, value: label }),
    onDeleteGroup: (workspaceId, groupId, label) =>
      ui.openOverlay({ kind: 'group-delete', workspaceId, groupId, label }),
    onRenameVirtualWorkspace: (groupId, label) =>
      ui.openOverlay({ kind: 'virtual-workspace-name', groupId, value: label }),
    onDeleteVirtualWorkspace: (groupId, label) =>
      ui.openOverlay({ kind: 'virtual-workspace-delete', groupId, label }),
  }

  // 两袋动作的字段名与 `RegionListCommands` 逐格同名，直接合并后按消费方的窄形状读
  // 复制不是「改分组」也不是「改嵌套」，但它同样随行下发，因此并在这里
  const commands: RegionListCommands = { ...groupActions, ...nestActions, copyId }

  // 递归层需要的布局与交互状态是整份 `layout` / `ui` 的子集，靠结构类型直接交给它们
  const scope: WorkspaceNodeScope = {
    snapshot,
    layout,
    edits,
    commands,
    rowsByWorkspace,
    outline,
    index,
    currentSessionId,
    home,
    session,
    // 三段共用同一个比较器：不置顶时名次为空表，比较结果与不置顶时相同
    compareRows,
    alwaysVisibleSessionIds,
    useWorkspaceAccess: props.useWorkspaceAccess,
  }

  /**
   * 会话区段展开态交给子树的那一份
   *
   * 依赖只有那一条记录与写入口，因此这份 value 在一次渲染里恒同一引用
   */
  const sessionScopes: SessionScopes = useMemo(
    () => ({
      isExpanded: (ref) => ui.sessionScopes[sessionScopeKey(ref)] === true,
      toggle: (ref) => {
        const key = sessionScopeKey(ref)
        ui.writeSessionScope(key, ui.sessionScopes[key] !== true)
      },
      expand: (ref) => ui.writeSessionScope(sessionScopeKey(ref), true),
      clear: (ref) => ui.writeSessionScope(sessionScopeKey(ref), undefined),
    }),
    [ui.sessionScopes, ui.writeSessionScope],
  )

  const headerOverlays: RegionHeaderOverlays = {
    picker: {
      open: ui.pickerOpen,
      triggerRef: ui.pickerTrigger,
      onToggle: () => ui.setPickerOpen((open) => !open),
      onClose: () => ui.setPickerOpen(false),
    },
    viewOptions: {
      open: ui.viewOptionsOpen,
      triggerRef: ui.viewOptionsTrigger,
      onToggle: () => ui.setViewOptionsOpen((open) => !open),
      onClose: () => ui.setViewOptionsOpen(false),
    },
  }

  const headerCommands: RegionHeaderCommands = {
    onSelectFocus: pickerActions.selectFocus,
    onTogglePinned: pickerActions.selectPinned,
    onRenameEntry: pickerActions.renamePickerEntry,
    onDeleteEntry: pickerActions.deletePickerEntry,
    startVirtualWorkspaceCreate: nestActions.startVirtualWorkspaceCreate,
  }

  // 同上：提交入口的字段名与这两个动作袋逐格同名
  const dialogActions: RegionDialogActions = { ...groupActions, ...nestActions, commitFocusNew }

  // 窄栏，官方在这里也只留搜索与「添加工作区」两个入口（外加 shell 的展开入口）
  if (!wide) {
    return (
      <RegionLocaleProvider value={locale}>
        <RegionRailHeader
          addWorkspace={addWorkspace}
          renderFactorySlot={props.renderFactorySlot}
          search={search}
          newVirtualWorkspace={{ onCreate: nestActions.startVirtualWorkspaceCreate }}
        />
        <WorkspaceRail label={labels.title} onExpand={expandSidebar} />
      </RegionLocaleProvider>
    )
  }

  return (
    <RegionLocaleProvider value={locale}>
      <LocalViewOptionsProvider value={localViewOptions}>
        <SessionScopesProvider value={sessionScopes}>
        <ExpansionProvider value={expansion.read}>
        {/* 拖拽机制挂在根节点上：计划、监听与落点标记都不进 React 状态，
            这一层因此只是把 `beginDrag` 与两个属性助手交给下面的行与区域容器 */}
        <DndProvider region={dndRegion}>
        {/* 指示器样式挂在根节点上，列表里每一行读同一个值，不必逐行下发
            根节点同时交给拖拽机制当范围：侧边栏与对照 tab 双开时两边共享同一个 document，
            手势层靠它只认自己这一片里的拖放事件 */}
        <div className={styles.root} ref={attachRoot} data-wg-indicator={indicator}>
          <RegionHeaderArea
            layout={layout}
            overlays={headerOverlays}
            commands={headerCommands}
            searching={searching}
            nestingEnabled={snapshot.nested}
            onToggleNested={nestActions.requestNestedToggle}
            pinnedReorderable={pinnedReorderable}
            onRestorePinnedOrder={restorePinnedOrder}
            focusedKey={snapshot.picker.focused}
            addWorkspace={addWorkspace}
            renderFactorySlot={props.renderFactorySlot}
            search={search}
          />
          {/* 置顶区常驻在滚动区之外：它与 header 平级，不在 .list 里，
              因此列表怎么滚它都留在原位。无置顶项时组件自己返回 null，
              段头与分隔都不出现，那一段空间完整交还给列表 */}
          <PinnedSection
            entries={pinned}
            visibleCount={snapshot.pinnedVisibleCount}
            onTogglePin={toggleSessionPin}
            canPin={canPin}
            official={official}
            forkFollowsSourceGroup={snapshot.forkFollowsSourceGroup}
            registry={props.menuRegistry()}
            menuIcon={props.menuIcon}
            rowSlots={props.rowSlots()}
            standardHooks={standardHooks}
            useSessionAccess={props.useSessionAccess}
            onOpenSession={openSession}
            statuses={statusSnapshot}
            zoneKey={PINNED_KEY}
            buildDragPlan={buildPinnedDragPlan}
          />
          <RegionListArea
            searching={searching}
            searchResult={searchResult}
            searchResultLimit={searchResultLimit}
            onOpenSearchResult={openSearchResult}
            scope={scope}
            flatRows={flatRows}
            stray={stray}
          />
          {/* 操作结果的提示：全区域只有这一处订阅那个源，因此同一时刻至多一条 */}
          <NoticeToast source={notice} />
          {/* 对话框挂在列表之外
            * 它们都是 portal 到 body 的浮层，放进 overflow
              容器只会多一层无用的裁剪上下文 */}
          <RegionDialogs
            overlay={ui.overlay}
            setOverlay={ui.openOverlay}
            layout={layout}
            workspaces={workspaces}
            snapshot={snapshot}
            sessions={sessions}
            archivedSessionIds={archivedSessionIds}
            useSessionAccess={props.useSessionAccess}
            useWorkspaceAccess={props.useWorkspaceAccess}
            official={official}
            actions={dialogActions}
          />
        </div>
        </DndProvider>
        </ExpansionProvider>
        </SessionScopesProvider>
      </LocalViewOptionsProvider>
    </RegionLocaleProvider>
  )
}
