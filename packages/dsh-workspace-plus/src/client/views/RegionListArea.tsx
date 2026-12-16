/**
 * 列表区：搜索态、平铺态与按工作区分组态三条分支
 *
 * 工作区区块的递归由 `WorkspaceNode` 承担，子工作区仍是一个完整的工作区块，只是从父工作区的撑开体里长出来
 * 它自己属于哪个容器、往下又有哪些子工作区都问 `nesting`，深度因此不必沿递归手工累加
 * 行级 memo 的前提是 props 身份稳定，因此传下去的都是原语或内容稳定值
 *
 * 会话行元素由 `sessionRowElement` 统一构造：工作区内的行与未分组桶里的行共用同一套状态位
 * 悬停卡片与空白行取舍，两处只在菜单与归组上下文上不同
 *
 * 这一层只声明自己真正消费的那几格：折叠态、揭示标记、派生布局与四个语义回调
 * 区域容器持有的是更大的交互状态与布局，逐字段转发会让这里跟着别人一起变，因此按形状收窄
 */
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { useCallback, useMemo, useRef } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { CopyNoticeHandle } from '../copyNotice.ts'
import type { OfficialSessionActions } from '../actions.ts'
import type { MenuRegistryFace } from '../menuRegistry.ts'
import type { RowSlotFace, StandardHooks } from '../rowSlots.ts'
import { containsSession } from '../data/rows.ts'
import { groupIdOfSession } from '../data/sessions.ts'
import type { Outline } from '../hooks/useOutline.ts'
import { rowsUnder } from '../hooks/useOutline.ts'
import { ROOT_KEY, scrollProps, virtualWorkspaceBodyKey, looseKey } from '../data/dnd/protocol.ts'
import { areaShapeOf } from '../data/dnd/zones.ts'
import type { DragPlan, OrderDragging } from '../data/dnd/protocol.ts'
import { orderDragPlan, sessionGroupingPlan, workspaceTreeDragPlan } from '../data/dnd/plan.ts'
import { debugWarn } from '../utils/debug.ts'
import type { Nesting } from '../data/nest.ts'
import type { OutlineRow } from '../data/outline.ts'
import type { OutlineIndex } from '../data/dnd/outlineIndex.ts'
import { relativeTimeOfRow, statusViewOfRow } from '../data/rows.ts'
import type { SearchMatch, SessionSearchResult } from '../data/search.ts'
import type { RootGroup, RootListing } from '../data/outline.ts'
import type { Group } from '../remote.ts'
import type { SessionRow } from '../data/types.ts'
import type { RegionLabels } from '../labels.ts'
import { UNGROUPED_KEY } from '../store/viewMode.ts'
import { useExpansion } from '../hooks/useExpansion.ts'
import { hasMovableParentGroup } from '../menus.tsx'
import type { MenuGroup, ParentGroupMenuInput, VirtualWorkspaceMenuInput } from '../menus.tsx'
import type { WorkspaceGroupsSnapshot } from '../remote.ts'
import { abbreviateHomePath } from '../utils/pathUtils.ts'
import { useLocale } from '../hooks/useLocale.ts'
import { useLocalViewOptions } from '../hooks/useLocalViewOptions.ts'
import { useDnd } from '../hooks/useDnd.ts'
import { ExpandableBody } from './components/ExpandableBody.tsx'
import { SearchResults } from './SearchControl.tsx'
import { SessionList } from './SessionList.tsx'
import { SessionRowItem } from './SessionRowItem.tsx'
import type { SessionGroupingContext } from './SessionRowItem.tsx'
import { GroupSection } from './GroupSection.tsx'
import { VirtualWorkspaceSection } from './VirtualWorkspaceSection.tsx'
import { WorkspaceRow } from './WorkspaceRow.tsx'
import { WorkspaceSection } from './WorkspaceSection.tsx'
import regionStyles from './WorkspaceGroupsRegion.module.css'
import rowsStyles from './components/rows.module.css'
import clsx from 'clsx'

/**
 * 会话行工厂消费的那两格文案
 *
 * 两个工厂是普通函数而不是组件（行由 `map` 生成，写成组件会给每一行多挂一层 fiber）
 * 因此它们不能自己调 `useLocale()`，文案由调用点作为实参交给它们
 */
export interface SessionRowLabels {
  /** 状态位的分组文案，行首那个点与卡片那几条都从它推导 */
  status: RegionLabels['status']
  /** 悬停卡片里的相对时间模板（`…前`），与行尾那份紧凑形态不同 */
  hoverTimeAgo: RegionLabels['hover']['timeAgo']
}

/**
 * 渲染一个会话行所需的稳定上下文
 *
 * 只装随快照变化的数据与稳定引用的回调：这些字段会随行级 `memo` 的逐格比对走
 */
export interface SessionRowScope {
  currentSessionId: string | undefined
  official: OfficialSessionActions
  statusSnapshot: SessionStatusSnapshot
  /** 行尾与卡片相对时间的基准时刻，渲染当刻取一次 */
  now: number
  /** 宿主 home，会话卡片里的目录按它缩写成 `~` */
  home: string | undefined
  /** 官方右键菜单注册表，会话菜单的条目来源 */
  registry: MenuRegistryFace
  /** 按图标键取字形，注册表条目只给键 */
  menuIcon: ((key: string) => ReactNode) | undefined
  /** 四个行级子插槽的读取面 */
  rowSlots: RowSlotFace
  /**
   * 交给子插槽占用者的全局标准 hook
   *
   * 官方那些行内按钮（归档、置顶）先问 `useSessionAccess` 再决定渲不渲染
   * 不转交的话占用者拿到 undefined 就当函数调，插槽整条崩掉
   */
  standardHooks: StandardHooks
  /** 当前对端能不能对这个会话调某个动作，供本包自有的置顶与双击改名门控 */
  useSessionAccess?: ((sessionId: string, action: string) => boolean) | undefined
  /** 把一个标识写进剪贴板，会话行复制自己的 id 时用它 */
  copyId: CopyNoticeHandle['copy']
  revealSessionId: string | undefined
  acknowledgeReveal: (sessionId: string) => void
  openSession: (sessionId: string) => void
  /** 注册表全局的置顶集合，行尾那枚图钉据此判断自己那一格的状态 */
  pinnedSessionIds: ReadonlySet<string>
  /** 是否还能新增置顶，达到上限时未置顶行的图钉转禁用态 */
  canPin: boolean
  /** 切换一条会话的置顶 */
  onTogglePin: (sessionId: string) => void
  /**
   * 分叉出的会话是否跟随源会话落进同一个分组
   *
   * 关闭时分叉项交回注册表执行，与官方其他条目一样；打开时由本包接管，因为落位需要子会话 id
   * 它只影响本包这个菜单入口，同一件事在别的入口下仍是宿主自己的行为
   */
  forkFollowsSourceGroup: boolean
}

/** 列表侧消费的派生布局 */
export interface RegionListLayout {
  /** 聚焦生效后的切分：这一屏有哪些分组段、每段哪些工作区 */
  focusedListing: RootListing
  /** 未经聚焦裁剪的切分，工作区行的「移动工作区分组」菜单按它的分组段列出候选 */
  listing: RootListing
  nesting: Nesting
  workspaceById: ReadonlyMap<string, WorkspaceView>
  /** 真的聚焦在某一片内容上时，「未分组」区段整段隐藏 */
  focused: boolean
}

/**
 * 列表侧能打开的编辑入口
 *
 * 收的是「编辑哪个对象」而不是状态 setter，浮层形状因此对列表不可见
 */
export interface RegionListEdits {
  onNewGroup: (workspaceId: string) => void
  onRenameWorkspace: (workspaceId: string, title: string) => void
  onDeleteWorkspace: (workspaceId: string, label: string) => void
  onRenameGroup: (workspaceId: string, groupId: string, label: string) => void
  onDeleteGroup: (workspaceId: string, groupId: string, label: string) => void
  onRenameVirtualWorkspace: (groupId: string, label: string) => void
  onDeleteVirtualWorkspace: (groupId: string, label: string) => void
}

/** 列表侧消费的命令，都随行下发，因此是稳定引用 */
export interface RegionListCommands {
  /** 归档一个会话分组下的全部可见会话 */
  archiveGroupAll: (workspaceId: string, groupId: string) => void
  selectSessionGroup: (workspaceId: string, sessionId: string, id: string) => void
  selectVirtualWorkspace: (workspaceId: string, id: string) => void
  selectParentGroup: (workspaceId: string, id: string) => void
  createSessionIn: (workspaceId: string, groupId: string) => void
  /**
   * 把一个会话分组挪到同工作区的另一个分组之前
   *
   * `beforeGroupId` 为 undefined 表示挪到末尾
   */
  moveGroupBefore: (workspaceId: string, groupId: string, beforeGroupId: string | undefined) => void
  /** 把一个工作区分组挪到根节点的另一个分组之前，同上 */
  moveVirtualWorkspaceBefore: (groupId: string, beforeGroupId: string | undefined) => void
  /** 把一个工作区移入 / 移出虚拟工作区分组，空串表示移出到根节点 */
  moveWorkspaceToGroup: (workspaceId: string, groupId: string) => void
  /**
   * 把一个工作区挪到注册表里的另一个工作区之前
   *
   * 工作区类段落的顺序唯一来自注册表序，组内换位、同层子工作区换位与根节点平铺段换位都落到这一格
   * 改归属是 `moveWorkspaceToGroup` 的事
   * `beforeWorkspaceId` 为 undefined 表示挪到末尾
   */
  moveWorkspaceInOrder: (workspaceId: string, beforeWorkspaceId: string | undefined) => void
  /**
   * 把一个工作区连同它名下的子工作区放进某个祖先工作区的会话分组
   *
   * 与菜单里那条「移动到分组…」落到同一件事上：两条入口表达的都是「把这一条放进去」
   */
  nestWorkspaceInto: (workspaceId: string, parentId: string, groupId: string) => void
  /** 解除一个工作区的嵌套归属，它退回按 cwd 路径推导的位置 */
  unnestWorkspace: (workspaceId: string) => void
  /** 把一个标识写进剪贴板，两级分组头复制分组 id 时用它 */
  copyId: CopyNoticeHandle['copy']
}

/**
 * 一个工作区块递归渲染时共用的稳定上下文
 *
 * 布局、交互状态与编辑入口各自成格传的是窄形状而不是逐字段转发：递归层真正用到的只是其中几格
 * 全部字段都放进来会让每个消费方都以为自己能改任何东西
 */
export interface WorkspaceNodeScope {
  snapshot: WorkspaceGroupsSnapshot
  layout: RegionListLayout
  /**
   * 整片区域的行序列
   *
   * 渲染与拖拽都读它取「这一段有哪几条、谁排第几」，因此它由容器算一次后整份交给递归层
   */
  outline: Outline
  /**
   * 序列上的查询表：容器归属、同层兄弟与拖拽认的祖先
   *
   * 由上面那条序列扫出来，因此表里的位置与界面上的行是同一批：拖拽的落点范围恒等于渲染范围
   */
  index: OutlineIndex
  edits: RegionListEdits
  commands: RegionListCommands
  /** 会话 id -> 该工作区的会话行，只随会话快照重建 */
  rowsByWorkspace: ReadonlyMap<string, readonly SessionRow[]>
  currentSessionId: string | undefined
  home: string | undefined
  session: SessionRowScope
  /**
   * 会话行的排序比较器
   *
   * 递归层每一层都要用它，因此挂在作用域上而不是逐层当 prop 传
   * 它由容器按「置顶会话显示方式」选定，始终是同一个引用
   */
  compareRows: (a: SessionRow, b: SessionRow) => number
  /** 会话折叠的输入，始终展示并占额度的行 id */
  alwaysVisibleSessionIds: ReadonlySet<string>
  /**
   * 当前对端能不能对这个工作区调某个动作
   *
   * 与官方 WorkspaceBrowser 同一套全局标准 hook，行内新建、重命名、删除与排序据此门控
   * 缺省表示宿主没装相关服务，此时不额外限制
   */
  useWorkspaceAccess?: ((workspaceId: string, action: string) => boolean) | undefined
}

interface RegionListAreaProps {
  searching: boolean
  searchResult: SessionSearchResult
  searchResultLimit: number
  onOpenSearchResult: (match: SearchMatch) => void
  /** 递归层与这一层共用同一份上下文，由容器合成一次后整份传下来 */
  scope: WorkspaceNodeScope
  flatRows: readonly SessionRow[]
  stray: readonly SessionRow[]
}

export function RegionListArea(props: RegionListAreaProps): ReactElement {
  const { labels } = useLocale()
  const { mode: viewMode } = useLocalViewOptions()
  const expansion = useExpansion()
  const { dndZoneProps } = useDnd()
  const { scope } = props
  const { session, currentSessionId } = scope
  const rowLabels = sessionRowLabels(labels)

  /**
   * 根节点那一层的区域属性
   *
   * 工作区拖到分组结构之外的任何空白上都读作移出虚拟工作区分组
   * 这一格罩住整片列表，因此它是那类落点的兜底
   * 平铺在它上面的工作区行另各占一格，命中层先撞上行的键
   */
  const rootZone = dndZoneProps(ROOT_KEY)

  /**
   * 根节点工作区分组段的最新一份，供排序计划的构造器读取
   *
   * 与会话分组那一处同一取舍：分组段每次渲染都是新数组，放进依赖列会让构造器每渲染换一次引用
   * 构造器在调用当刻读它，依赖列只留稳定的那一格
   */
  const dragOrderGroups = useRef<readonly RootGroup[]>([])

  /** 拖起一个工作区分组头时的计划，同取舍 */
  const buildVirtualWorkspaceDragPlan = useCallback(
    (groupId: string) =>
      orderDragPlan({
        source: { kind: 'virtualWorkspace', groupId },
        // 组头与组体同属一片：指针停在组体里（任何一条工作区行、空组体那一大片）
        // 读出的仍是「排到这一整个分组之前 / 之后」
        shapeOf: (memberId) => areaShapeOf({ kind: 'virtual', id: memberId }),
        // 根节点那一层还平铺着未归组的工作区，它们不参与排序，因此这一段只收分组自己的顺序
        order: dragOrderGroups.current.map((section) => section.id),
        movingId: groupId,
        commit: (beforeGroupId) => scope.commands.moveVirtualWorkspaceBefore(groupId, beforeGroupId),
      }),
    [scope.commands.moveVirtualWorkspaceBefore],
  )

  const virtualWorkspaceDragging: OrderDragging = useMemo(
    () => ({ buildDragPlan: buildVirtualWorkspaceDragPlan }),
    [buildVirtualWorkspaceDragPlan],
  )

  dragOrderGroups.current = scope.layout.focusedListing.groups
  /** 末尾「未分组」桶的 header 行，序列里没有它就是这一段不露面 */
  const strayHead = rowsUnder(scope.outline, undefined).find((row) => row.kind === 'strayHead')

  if (props.searching) {
    return (
      <SearchResults
        result={props.searchResult}
        limit={props.searchResultLimit}
        currentSessionId={currentSessionId}
        statusOf={(match) => statusViewOfRow(match.row, session.statusSnapshot, labels.status).dot}
        onOpen={props.onOpenSearchResult}
      />
    )
  }

  if (viewMode === 'flat') {
    return (
      /* 平铺：全部可见会话在同一条列表里，与官方「单列表」（groupBy: 'flat'）一致
         这一支不挂滚动标记：平铺的行拖不动，整片也没有任何落点，让它跟着指针滚没有意义 */
      <div className={clsx(regionStyles.list, regionStyles.panel)}>
        <div className={rowsStyles.flatList}>
          {props.flatRows.map((row) => sessionRowElement(row, session, rowLabels))}
        </div>
        {props.flatRows.length === 0 ? <div className={rowsStyles.empty}>{labels.empty}</div> : null}
        <RegionNotes nested={scope.snapshot.nested} />
      </div>
    )
  }

  return (
    /* 按工作区：工作区分组段 + 未归组工作区 + 末尾的「未分组」桶
       根节点整片另带一格区域属性：工作区拖到分组结构之外的任何空白上都读作移出虚拟工作区分组
       这一格罩住整片列表，因此它是那类落点的兜底
       平铺在它上面的工作区行另各占一格，命中层先撞上行的键 */
    <div className={clsx(regionStyles.list, regionStyles.panel)} {...rootZone} {...scrollProps()}>
      {/* 根节点这一层按序列排：工作区分组 header 在前，未归组的工作区平铺在其后、不带区段头
          没有建过分组时序列里没有 header 行，全部工作区都是平铺的那些
          这一层因此不改变任何行的位置，也不再对着布局递归一遍 */}
      {rowsUnder(scope.outline, undefined).map((row) =>
        row.kind === 'virtualHead' ? (
          <VirtualWorkspaceSection
            key={row.key}
            head={row}
            hasMembers={rowsUnder(scope.outline, row).length > 0}
            expanded={expansion.isVirtualWorkspaceExpanded(row.groupId ?? '')}
            onToggle={() => expansion.toggleVirtualWorkspace(row.groupId ?? '')}
            onRename={() =>
              scope.edits.onRenameVirtualWorkspace(row.groupId ?? '', row.label ?? '')
            }
            onDelete={() =>
              scope.edits.onDeleteVirtualWorkspace(row.groupId ?? '', row.label ?? '')
            }
            copyId={scope.commands.copyId}
            orderDragging={virtualWorkspaceDragging}
            bodyZone={dndZoneProps(virtualWorkspaceBodyKey(row.groupId ?? ''))}
          >
            {rowsUnder(scope.outline, row).map((child) => (
              <WorkspaceNode key={child.key} head={child} scope={scope} />
            ))}
          </VirtualWorkspaceSection>
        ) : row.kind === 'workspaceHead' ? (
          <WorkspaceNode key={row.key} head={row} scope={scope} />
        ) : null,
      )}
      {/* 未分组桶排在全部工作区之后，与官方一致
        * 序列里没有这一段时整段不渲染，聚焦时它本来就不进序列 */}
      {strayHead === undefined ? null : (
        <section className={rowsStyles.workspace}>
          {/* 「未分组」桶不是真实工作区：没有身份可交给注册表，因此只挂注册表面与自有的开关 */}
          <WorkspaceRow
            title={labels.ungrouped}
            expanded={expansion.isWorkspaceExpanded(UNGROUPED_KEY)}
            folderActive={
              expansion.isWorkspaceExpanded(UNGROUPED_KEY) &&
              containsSession(props.stray, currentSessionId)
            }
            onToggle={() => expansion.toggleWorkspace(UNGROUPED_KEY)}
            registry={session.registry}
            menuIcon={session.menuIcon}
          />
          <ExpandableBody open={expansion.isWorkspaceExpanded(UNGROUPED_KEY)}>
            <div className={rowsStyles.workspaceBody}>
              {/* 这些会话不属于任何工作区，没有分组可归，因此菜单里只有官方操作块（归组项无处落） */}
              <div className={rowsStyles.sessions}>
                <SessionList
                  scope={{ kind: 'stray' }}
                  rows={rowsUnder(scope.outline, strayHead)}
                  total={strayHead.total ?? 0}
                  open={expansion.isWorkspaceExpanded(UNGROUPED_KEY)}
                  revealSessionId={session.revealSessionId}
                  renderSession={(row) => sessionRowElement(row, session, rowLabels)}
                />
              </div>
            </div>
          </ExpandableBody>
        </section>
      )}
      <RegionNotes nested={scope.snapshot.nested} />
    </div>
  )
}

/**
 * 从区域文案里摘出行工厂要用的那两格
 */
function sessionRowLabels(labels: RegionLabels): SessionRowLabels {
  return { status: labels.status, hoverTimeAgo: labels.hover.timeAgo }
}

/**
 * 一个工作区区块，以及它体内按 cwd 路径挂着的子工作区
 *
 * 递归由这一个组件承担，子工作区仍是一个完整的工作区块，只是从父工作区的撑开体里长出来
 * 它自己属于哪个容器、往下又有哪些子工作区都问 `nesting`，深度因此不必沿递归手工累加
 *
 * 行级 memo 的前提是 props 身份稳定，因此这里传下去的都是原语或内容稳定值
 */
function WorkspaceNode({
  head,
  scope,
}: {
  head: OutlineRow
  scope: WorkspaceNodeScope
}): ReactElement | null {
  const workspaceId = head.workspaceId
  const { labels } = useLocale()
  const { snapshot, layout, edits, commands, rowsByWorkspace } = scope
  const expansion = useExpansion()
  const { dndZoneProps } = useDnd()
  // 工作区级动作用官方访问 Hook 门控：每个工作区节点各自调用，Hook 次序按实例稳定
  // 在这些 Hook 之前不写提前 return，否则工作区缺失时 Hook 次序会变
  const useWorkspaceAccess = scope.useWorkspaceAccess
  const canCreate = useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'session/create')
  const canRename = useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'workspace/rename')
  const canDelete = useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'workspace/delete')
  const canReorder = useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'workspace/insertBefore')

  /**
   * 这一段布局的最新一份，供拖拽计划的构造器读取
   *
   * 分组段每次渲染都是新数组，放进依赖列会让构造器每渲染换一次引用，行级 memo 随之整片失效
   * 构造器因此在调用当刻读它，依赖列只留真正稳定的那几格
   * 与 `ExpandableBody` 把节奏参数放进 ref 同一取舍：只用于换算与下发的值不进依赖
   */
  const dragBuilt = useRef<readonly Group[]>([])

  /**
   * 拖起这一条会话时的计划
   *
   * 与 `selectSessionGroup` 同理是 `useCallback`：它会随归组上下文到达每一行
   * 行级 memo 按引用比对，每渲染新建一个会让整片列表的 memo 失效
   *
   * 计划只声明归属变更：落到哪个容器上就归入哪个容器，段内位次不在它手里
   * 来源当前所在的分组由构造当刻的布局读出，那一份与渲染用的是同一份数据
   */
  const buildDragPlan = useCallback(
    (sessionId: string) =>
      sessionGroupingPlan({
        workspaceId,
        sessionId,
        currentGroupId: dragBuilt.current.find((group) => group.sessionIds.includes(sessionId))?.id ?? '',
        sections: dragBuilt.current,
        moveToGroup: (groupId) =>
          commands.selectSessionGroup(
            workspaceId,
            sessionId,
            groupId === '' ? 'ungroup' : `group:${groupId}`,
          ),
      }),
    [workspaceId, commands.selectSessionGroup, scope.index],
  )

  /**
   * 拖起一个会话分组头时的计划
   *
   * 同取舍：分组顺序每次渲染都是新数组，构造器在调用当刻读那份 ref，依赖列只留稳定的两格
   * 换位写的是这个工作区分组的顺序，因此与会话归组落在两个不同的宿主方法上
   */
  const buildGroupDragPlan = useCallback(
    (groupId: string) =>
      orderDragPlan({
        source: { kind: 'sessionGroup', workspaceId, groupId },
        // 同上一处：组头与组体是同一件事的两个入口
        shapeOf: (memberId) => areaShapeOf({ kind: 'group', workspaceId, groupId: memberId }),
        // 只收分组自己的顺序，会话行不在这段里，因此拖到组内会话上也读不出落点
        order: dragBuilt.current.map((group) => group.id),
        movingId: groupId,
        commit: (beforeGroupId) => commands.moveGroupBefore(workspaceId, groupId, beforeGroupId),
      }),
    [workspaceId, commands.moveGroupBefore],
  )

  // 整袋接线按引用下发：构造器已经稳定，包一层新对象会让「稳定」在这一层白做
  const groupDragging: OrderDragging = useMemo(
    () => ({ buildDragPlan: buildGroupDragPlan }),
    [buildGroupDragPlan],
  )

  /**
   * 拖起一条工作区行时的计划
   *
   * 枚举面与合法性判定都收在 `dropAreasOf` 那一层，这里只交出索引与四个写入出口
   * 移入 / 移出虚拟分组走 `moveWorkspace`，换位一律走官方 `insertBefore`
   * 注册表序是各层共用的顺序来源，会话分组那一族则走 `nestWorkspaces` 与 `unnestWorkspaces`
   */
  const buildWorkspaceDragPlan = useCallback(
    (memberId: string) =>
      workspaceTreeDragPlan({
        index: scope.index,
        workspaceId: memberId,
        // 四个写入出口是这次投放真正要做的那件事
        // 视觉层交回的是「框在哪一片、线在哪一行」，两者可以各自沿链找
        // 只有在这里才看得出它们落成了哪个动作——框与线是否指向同一件事，只能在这里对照
        moveToGroup: (groupId) => {
          debugWarn('write: moveToGroup', { workspace: memberId, groupId: groupId === '' ? '(root)' : groupId })
          commands.moveWorkspaceToGroup(memberId, groupId)
        },
        reorder: (beforeWorkspaceId) => {
          debugWarn('write: reorder', { workspace: memberId, before: beforeWorkspaceId ?? '(end)' })
          commands.moveWorkspaceInOrder(memberId, beforeWorkspaceId)
        },
        nestInto: (parentId, groupId) => {
          debugWarn('write: nestInto', { workspace: memberId, parent: parentId, groupId })
          commands.nestWorkspaceInto(memberId, parentId, groupId)
        },
        unnest: () => {
          debugWarn('write: unnest', { workspace: memberId })
          commands.unnestWorkspace(memberId)
        },
      }),
    [
      scope.index,
      commands.moveWorkspaceToGroup,
      commands.moveWorkspaceInOrder,
      commands.nestWorkspaceInto,
      commands.unnestWorkspace,
    ],
  )

  const workspaceDragging: OrderDragging = useMemo(
    () => ({ buildDragPlan: buildWorkspaceDragPlan }),
    [buildWorkspaceDragPlan],
  )

  const workspace = layout.workspaceById.get(workspaceId)
  // 布局只包含快照里存在的工作区，因此这里不会落空，防御一下避免类型断言
  if (workspace === undefined) return null
  const expanded = expansion.isWorkspaceExpanded(workspaceId)
  // 会话分组名单只用于归组候选与换位换算：段内的画法已经全在序列上
  const groups = snapshot.byWorkspace[workspaceId] ?? []
  dragBuilt.current = groups
  // 归组菜单只要身份与名字：会话数变了不影响它，行级 memo 因此不必跟着变
  const menuGroups: readonly MenuGroup[] = groups.map((group) => ({
    id: group.id,
    label: group.name,
  }))
  /**
   * 该工作区行上那份「移动工作区分组」菜单的选项集
   *
   * 归属与可选分组都随行而变，因此不能与行文案一起缓存
   * 每行一份新对象，工作区行不做行级 memo，这一份每渲染重建一次
   */
  const virtualWorkspaceMenu: VirtualWorkspaceMenuInput = {
    sections: layout.listing.groups.map((group) => ({ id: group.id, label: group.label })),
    currentGroupId: layout.listing.groupOf.get(workspaceId) ?? '',
    // 菜单项用带省略号的那份：点下去还要再填一次名字
    newLabel: labels.newVirtualWorkspaceMenu,
    moveToLabel: labels.moveToVirtualWorkspace,
    ungroupLabel: labels.ungroupWorkspace,
  }

  /**
   * 该工作区行上那份「移动到分组…」菜单的选项集
   *
   * 候选是它 cwd 路径上的任意一个现存祖先，放进谁的分组谁就是父工作区——因此不是一个自动选定的最近祖先
   * 已经被它放进的那个分组不出现在候选里，把自己已在的分组再列一次是无意义的操作
   * 祖先按从近到远列出，与列表里的层级顺序一致
   */
  const parentGroupMenu = ((): ParentGroupMenuInput | undefined => {
    const binding = layout.nesting.bindingOf(workspaceId)
    const current =
      binding === undefined
        ? undefined
        : { parentId: binding.workspaceId, groupId: binding.groupId }
    const candidates = layout.nesting.ancestorsOf(workspaceId).map((parentId) => {
      const parent = layout.workspaceById.get(parentId)
      return {
        parentId,
        parentLabel: parent?.title ?? parentId,
        groups: (snapshot.byWorkspace[parentId] ?? []).map((group) => ({
          id: group.id,
          label: group.name,
        })),
      }
    })
    const input: ParentGroupMenuInput = {
      candidates,
      current,
      moveToLabel: labels.nested.moveToGroup,
      ungroupLabel: labels.nested.ungroupChild,
    }
    // 既没有可移入的目标、也不在任何一个分组里时整项不渲染，留着就是一个点不动的死入口
    // 这与「虚拟工作区分组」那一项不同——那一项的子菜单里总有一个「新建」可点
    // 已在某个分组里时仍要留着它，那时它以禁用态与下方的「移出分组」并列
    if (!hasMovableParentGroup(input) && current === undefined) return undefined
    return input
  })()

  /** 本工作区体内的直接下层：子工作区 header 、会话分组 header 、未归组那一段，以及空态 */
  const body = rowsUnder(scope.outline, head)
  const nestedHeads = body.filter((row) => row.kind === 'workspaceHead')
  const groupHeads = body.filter((row) => row.kind === 'groupHead')
  const looseRows = body.filter((row) => row.kind === 'session' || row.kind === 'overflow')
  const emptyRows = body.filter((row) => row.kind === 'empty')

  return (
    <WorkspaceSection
      key={workspaceId}
      workspaceId={workspaceId}
      head={head}
      hasBody={body.length > 0}
      row={{
        title: workspace.title,
        expanded,
        // 官方只在「展开且含当前会话」时把文件夹染成强调色
        folderActive:
          expanded &&
          containsSession(rowsByWorkspace.get(workspaceId) ?? [], scope.currentSessionId),
        virtualWorkspace: virtualWorkspaceMenu,
        parentGroup: parentGroupMenu,
        // 「移动工作区分组」入口：把该工作区放进某个根节点分组，或先建一个再放
        onSelectVirtualWorkspace: (id) => commands.selectVirtualWorkspace(workspaceId, id),
        onSelectParentGroup: (id) => commands.selectParentGroup(workspaceId, id),
        // 卡片文案走官方 workspace 语言包，它必然在场（见 RegionActions.official）
        hover: {
          label: workspace.title,
          path: abbreviateHomePath(workspace.path, scope.home),
          created: labels.hover.created(Date.parse(workspace.createdAt)),
        },
        hoverCopy: workspace.path,
        onToggle: () => expansion.toggleWorkspace(workspaceId),
        ...(canCreate ? { onCreateSession: () => commands.createSessionIn(workspaceId, '') } : {}),
        onNewGroup: () => edits.onNewGroup(workspaceId),
        ...(canRename ? { onRename: () => edits.onRenameWorkspace(workspaceId, workspace.title) } : {}),
        ...(canDelete ? { onDelete: () => edits.onDeleteWorkspace(workspaceId, workspace.title) } : {}),
        // 注册表按 workspace 目标解析：第三方插件注册进这个目标的行只有这里能出现
        registry: scope.session.registry,
        menuIcon: scope.session.menuIcon,
        // path 不是可省的：官方的 open-in-app 那个提供者按它 stat 目录再打开文件管理器
        workspaceTarget: { workspaceId, path: workspace.path, displayTitle: workspace.title },
      }}
      workspaceDragging={canReorder ? workspaceDragging : undefined}
    >
      {/* 子工作区排在会话分组之前，与分组内部同一顺序，文件夹在前 */}
      {nestedHeads.length === 0 ? null : (
        <div className={rowsStyles.nest}>
          {nestedHeads.map((row) => (
            <WorkspaceNode key={row.key} head={row} scope={scope} />
          ))}
        </div>
      )}
      {groupHeads.map((row) => (
        <GroupNode
          key={row.key}
          head={row}
          scope={scope}
          orderDragging={groupDragging}
          buildDragPlan={buildDragPlan}
        />
      ))}
      {/* 未归组的会话平铺在工作区下，不套任何分组头
          指示器不占行内流，会话行的标题因此落在同级容器的图标列上，与会话分组头、子工作区行都不重合 */}
      {looseRows.length === 0 ? null : (
        <div className={rowsStyles.sessions} {...dndZoneProps(looseKey(workspaceId))}>
          <SessionList
            scope={{ kind: 'loose', workspaceId }}
            rows={looseRows}
            total={head.total ?? 0}
            open={expanded}
            revealSessionId={scope.session.revealSessionId}
            renderSession={(row) =>
              sessionRowElement(row, scope.session, sessionRowLabels(labels), {
                workspaceId,
                sections: menuGroups,
                currentGroupId:
                  groups.find((group) => group.sessionIds.includes(row.id))?.id ?? '',
                onSelectGroup: commands.selectSessionGroup,
                buildDragPlan,
              })
            }
          />
        </div>
      )}
      {/* 空态也是撑开体里要露面的子元素，与行一样参与逐个淡入 */}
      {emptyRows.map((row) => (
        <div key={row.key} className={rowsStyles.empty} data-wg-stagger="">
          {labels.empty}
        </div>
      ))}
    </WorkspaceSection>
  )
}

/** 一个会话分组的 header ：分组头 + 组体 */
function GroupNode({
  head,
  scope,
  orderDragging,
  buildDragPlan,
}: {
  head: OutlineRow
  scope: WorkspaceNodeScope
  orderDragging: OrderDragging
  buildDragPlan: (sessionId: string) => DragPlan
}): ReactElement {
  const { labels } = useLocale()
  const expansion = useExpansion()
  const { edits, commands } = scope
  const workspaceId = head.workspaceId
  const groupId = head.groupId ?? ''
  // 分组行在某个工作区体内，新建会话受该工作区的 session/create 权限约束
  const useWorkspaceAccess = scope.useWorkspaceAccess
  const canCreate = useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'session/create')
  const canArchive =
    useWorkspaceAccess === undefined ? true : useWorkspaceAccess(workspaceId, 'workspace/archiveAllSessions')
  const label = head.label ?? ''
  const body = rowsUnder(scope.outline, head)
  const nestedHeads = body.filter((row) => row.kind === 'workspaceHead')
  const sessionRows = body.filter((row) => row.kind === 'session' || row.kind === 'overflow')
  const groupExpanded = expansion.isGroupExpanded({ workspaceId, groupId })
  // 归组菜单问的是这个工作区名下的全部分组，与会话分组自己那一层无关
  const groups = scope.snapshot.byWorkspace[workspaceId] ?? []
  const menuGroups: readonly MenuGroup[] = groups.map((group) => ({
    id: group.id,
    label: group.name,
  }))
  return (
    <GroupSection
      head={head}
      workspaceId={workspaceId}
      hasBody={body.length > 0}
      expanded={groupExpanded}
      onToggle={() => expansion.toggleGroup({ workspaceId, groupId })}
      onRename={() => edits.onRenameGroup(workspaceId, groupId, label)}
      onDelete={() => edits.onDeleteGroup(workspaceId, groupId, label)}
      {...(canArchive ? { onArchiveAll: () => commands.archiveGroupAll(workspaceId, groupId) } : {})}
      archiveAllDisabled={(head.count ?? 0) === 0}
      {...(canCreate ? { onCreateSession: () => commands.createSessionIn(workspaceId, groupId) } : {})}
      copyId={commands.copyId}
      orderDragging={orderDragging}
    >
      {/* 组内同样是「子工作区 -> 会话」，先文件夹后文件，与父工作区体内同一顺序 */}
      {nestedHeads.length === 0 ? null : (
        <div className={rowsStyles.nest}>
          {nestedHeads.map((row) => (
            <WorkspaceNode key={row.key} head={row} scope={scope} />
          ))}
        </div>
      )}
      {sessionRows.length === 0 ? null : (
        // 组内会话行不带区域键：整块分组那一格接得住归组，落在行上会一路走到它
        <div className={rowsStyles.sessions}>
          <SessionList
            scope={{ kind: 'group', workspaceId, groupId }}
            rows={sessionRows}
            total={head.total ?? 0}
            open={groupExpanded}
            revealSessionId={scope.session.revealSessionId}
            renderSession={(row) =>
              sessionRowElement(row, scope.session, sessionRowLabels(labels), {
                workspaceId,
                sections: menuGroups,
                currentGroupId: groupIdOfSession(groups, row.id),
                onSelectGroup: commands.selectSessionGroup,
                buildDragPlan,
              })
            }
          />
        </div>
      )}
    </GroupSection>
  )
}

/**
 * 一个会话行行尾与卡片要用的时间文案
 *
 * 两处只在格式化函数上不同：行尾是官方的紧凑形态，卡片要套「…前」模板
 */
function rowTimes(
  row: SessionRow,
  context: SessionRowScope,
  labels: SessionRowLabels,
): {
  time: string | undefined
  hoverTime: string | undefined
} {
  const { official, now } = context
  return {
    time: relativeTimeOfRow(row, official.relativeTime, now),
    hoverTime: relativeTimeOfRow(row, labels.hoverTimeAgo, now),
  }
}

/**
 * 渲染一个会话行
 *
 * `grouping` 缺省表示该行没有分组可归（平铺列表与未分组桶）：那一层少了归组菜单项
 * 行本身其余的取值完全相同，因此不另写一个工厂
 *
 * 空白行的名字取语言包的固定名（官方 `session.new`），并且像官方一样不挂行尾菜单
 * 它只是「准备开始一个新会话」的占位，没有会话可重命名或归档
 *
 * 传下去的字段都是原语或稳定引用，动作传的是未绑定的函数本身，行级 memo 要按字段比对，任何一处每渲染新建都会让它整片失效
 */
export function sessionRowElement(
  row: SessionRow,
  context: SessionRowScope,
  labels: SessionRowLabels,
  grouping?: SessionGroupingContext,
): ReactElement {
  // 只有被打开的那一行带揭示请求，它的闭包每渲染新建一份，因此每次重渲染会让这一行重渲染一次——行滚进可视区并回报后标记即被清掉
  // 这个代价只落在该行上
  const reveal =
    row.id === context.revealSessionId ? () => context.acknowledgeReveal(row.id) : undefined
  // 状态只推导一次，行首那个点与卡片那几条取自同一份结果
  const view = statusViewOfRow(row, context.statusSnapshot, labels.status)
  const { time, hoverTime } = rowTimes(row, context, labels)
  // 置顶两格由行的上下文统一下发：行本身不知道自己在不在置顶集合里
  // 空白会话是「准备开始一个新会话」的占位，不提供置顶入口
  const pin = row.blank
    ? {}
    : {
        pinned: context.pinnedSessionIds.has(row.id),
        canPin: context.canPin,
        onTogglePin: context.onTogglePin,
      }
  return (
    <SessionRowItem
      key={row.id}
      row={row}
      title={row.blank ? null : row.title}
      selected={row.id === context.currentSessionId}
      useSessionAccess={context.useSessionAccess}
      status={view.dot}
      time={time}
      grouping={grouping}
      official={context.official}
      forkFollowsSourceGroup={context.forkFollowsSourceGroup}
      registry={context.registry}
      menuIcon={context.menuIcon}
      rowSlots={context.rowSlots}
      standardHooks={context.standardHooks}
      // 空白会话的标题是语言包的占位文案，不是会话内容，复制它没有意义
      card={{
        path: row.cwd === undefined ? undefined : abbreviateHomePath(row.cwd, context.home),
        time: hoverTime,
        statuses: view.statuses,
        // 空白会话没有存储标题，空标题的未命名会话也没有可复制的内容
        copy: row.blank || row.title === '' ? undefined : row.title,
      }}
      {...pin}
      onOpenSession={context.openSession}
      onReveal={reveal}
    />
  );
}

/**
 * 列表底部那两条说明
 *
 * 嵌套开关是根节点级的设置，平铺列表下也要说明它被关掉了
 */
function RegionNotes({ nested }: { nested: boolean }): ReactElement {
  const { labels } = useLocale()
  return (
    <>
      {nested ? null : (
        <div className={clsx(rowsStyles.note, rowsStyles.noteNested)} role="status">
          {`${labels.nested.disabledNote} ${labels.nested.reEnableHint}`}
        </div>
      )}
    </>
  )
}
