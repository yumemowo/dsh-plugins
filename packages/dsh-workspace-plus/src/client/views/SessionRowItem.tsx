/**
 * 会话行条目：一整行加上它的两个面板与悬停卡片
 *
 * 行本身就是 `SessionRowView`，本组件补的是「这一行能做什么」：
 *   - 行尾 `...` 菜单与行右键菜单，两者共用同一批条目与同一段分派，因此同一个 id 在两个入口下落到同一件事
 *   - 悬停卡片，整卡可点即复制标题
 * 菜单内容分三段：本包的置顶项、官方那四项、一条分隔线之后的归组项
 * 官方那四项（重命名 / 分叉 / 归档 / 复制 Session ID）由官方右键菜单注册表供
 * 置顶项由本包自己实现，官方那份不认本包的置顶上限（见 `SessionPinMenuInput`）
 * 归组项只在有分组上下文的行上出现
 * 「未分组」桶里的会话不属于任何工作区，没有分组可落，因此那些行只有前两段
 *
 * 新建中（空白）会话行没有会话可操作，与官方一样整条行都不挂菜单，那条行只是「准备开始一个新会话」的占位，对它重命名或归档都无从谈起
 *
 * 置顶区里的行也走这一个组件：那些行不给归组项，也不给卡片
 * 它们的拖拽计划单独经 `dragPlan` 给，没有归组上下文
 *
 * 菜单开合状态收敛在本组件内：行组件在 map 回调里生成，把 useState 留在行内会让每行无条件多挂一组 hook 状态，独立组件则按需挂载
 * 重命名对话框也留在这里——只有真正打开过的行才付出这份状态
 */
import { memo, useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { HoverCard, IconEllipsisOutlineRegular, Menu } from '../runtime.ts'
import { SESSION_PIN_ITEM, buildSessionMenuItems, buildSessionPinItem, sameMenuGroups } from '../menus.tsx'
import { sameSessionStatus, sameSessionStatuses } from '../data/status.ts'
import { SessionRowView } from './SessionRowView.tsx'
import type { SessionRowViewProps } from './SessionRowView.tsx'
import { useRowContextMenu } from './components/RowContextMenu.tsx'
import { useRowMenu } from '../hooks/useRowMenu.ts'
import { OFFICIAL_FORK_MENU_ID, OFFICIAL_PIN_MENU_ID, sessionTarget } from '../menuRegistry.ts'
import type { MenuRegistryFace } from '../menuRegistry.ts'
import { OFFICIAL_PIN_SLOT_ID, ROW_SLOTS } from '../rowSlots.ts'
import type { RowSlotFace, StandardHooks } from '../rowSlots.ts'
import { SessionHoverContent } from './components/HoverCards.tsx'
import { NameDialog } from './components/dialogs/NameDialog.tsx'
import { useLocale } from '../hooks/useLocale.ts'
import { useDnd, useRowDragging } from '../hooks/useDnd.ts'
import type { DragStartEvent } from '../hooks/useDnd.ts'
import { rowIdProps } from '../data/dnd/protocol.ts'
import type { DragPlan } from '../data/dnd/protocol.ts'
import type { OfficialSessionActions } from '../actions.ts'
import type { SessionStatus } from '../data/status.ts'
import type { MenuGroup } from '../menus.tsx'
import type { SessionRow } from '../data/types.ts'
import rowsStyles from './components/rows.module.css'
import menusStyles from '../menus.module.css'

/**
 * 一个会话行的归组上下文，缺省表示该行没有分组可归
 *
 * 只装数据与稳定引用的动作：行级 memo 按字段比对这个对象，把每次渲染新建的闭包放进来会让比对落空
 */
export interface SessionGroupingContext {
  /** 该会话所在的工作区，归组动作要用它定位 */
  workspaceId: string
  /** 该会话所在工作区的全部分组 */
  sections: readonly MenuGroup[]
  /** 目标会话当前所属分组 id，空串表示未归组 */
  currentGroupId: string
  /**
   * 归组选中项：`ungroup` 或 `group:<id>`
   *
   * 接收工作区与会话 id 而不是提前绑定：这个动作由区域组件缓存，因此对所有行是同一个引用，行自己在组件内把 id 绑上去
   */
  onSelectGroup: (workspaceId: string, sessionId: string, id: string) => void
  /**
   * 拖起这一条会话时的计划
   *
   * 收会话 id 而不是提前绑定：区域组件把同一个构造器交给它名下所有行，行自己在组件内把 id 绑上去
   * 该构造器由 `useCallback` 稳定，因此这个字段对所有行是同一个引用
   */
  buildDragPlan: (sessionId: string) => DragPlan
}

/**
 * 本组件自己算、因此不收的几格
 *
 * `sessionId` 由 `row` 派生，`action` 与 `onContextMenu` 就是下面那两个面板本身，调用方给不了
 * `panelOpen` 同理：它由这两个面板的开合状态算出来，收下来既会被覆盖、又让调用方以为它说了算
 * `onRenameRequest` 也一样：改名对话框在本组件里，双击标题只是它的另一个入口
 */
type ComputedHere = 'sessionId' | 'action' | 'onContextMenu' | 'panelOpen' | 'onRenameRequest'

/**
 * 悬停卡片的输入
 *
 * 不给整格表示这一行不挂卡片（置顶区里的行如此）
 * 卡片由本组件挂而不是行组件，它要在行内 `...` 菜单或右键菜单开着时让位，而那两个状态都在本组件里
 */
export interface SessionRowCardInput {
  /** 会话的工作目录（已按宿主 home 缩写），缺省时卡片里不显示这一行 */
  path?: string | undefined
  /** 相对时间文案（`5分钟前`），缺省时卡片里不显示这一行 */
  time?: string | undefined
  /**
   * 卡片里逐条列出的状态，缺省回退成只有行上那一条
   *
   * 与行首那枚指示器分开传：行上空闲不画指示器，卡片里却要像官方一样把「空闲」也列出来
   */
  statuses?: readonly SessionStatus[] | undefined
  /** 可复制的内容，取会话标题，缺省表示卡片只读（新建中的空白行） */
  copy?: string | undefined
}

export interface SessionRowItemProps extends Omit<SessionRowViewProps, ComputedHere> {
  row: SessionRow
  /**
   * 官方右键菜单注册表
   *
   * 会话菜单以它为准：官方与第三方插件注册进 `session` 的动作都能出现
   * 本包的置顶项与归组项分别接在它前后两端
   */
  registry: MenuRegistryFace
  /** 按图标键取字形，注册表条目只给键 */
  menuIcon?: ((key: string) => ReactNode) | undefined
  /**
   * 四个行级子插槽的读取面
   *
   * 由区域在渲染期闭合，占用者可能晚于本包加载
   */
  rowSlots: RowSlotFace
  /** 交给行级子插槽占用者的全局标准 hook */
  standardHooks: StandardHooks
  /** 归组上下文，缺省时菜单里没有归组项 */
  grouping?: SessionGroupingContext | undefined
  /**
   * 拖起这一条会话时的计划构造器
   *
   * 与 `grouping.buildDragPlan` 是同一种东西，来源不同：那一格随归组上下文一起给，这一格单独给
   * 置顶区里的行没有归组上下文，但仍是置顶那一段的成员，因此另开一格
   * 两格都在时以归组上下文为准，列表里的行走的都是它
   */
  dragPlan?: ((sessionId: string) => DragPlan) | undefined
  /** 官方会话操作与文案 */
  official: OfficialSessionActions
  /** 当前对端能不能对这个会话调某个动作；缺省表示不额外限制 */
  useSessionAccess?: ((sessionId: string, action: string) => boolean) | undefined
  /**
   * 分叉项是否由本包接管
   *
   * 打开时本包执行分叉，好把分叉出的会话落进源会话所在的分组
   * 关闭时交回注册表，与官方其他条目一样，落位因此是宿主自己的行为
   */
  forkFollowsSourceGroup: boolean
  /** 悬停卡片，缺省表示这一行不挂卡片 */
  card?: SessionRowCardInput | undefined
}

/** 接管分叉项时的拦截名单；开关关着时交回注册表执行 */
const INTERCEPTED_MENU_IDS: readonly string[] = [OFFICIAL_FORK_MENU_ID]
const NOTHING_INTERCEPTED: readonly string[] = []

/** 排掉官方置顶项时的名单；行没有置顶入口时用空数组 */
const OFFICIAL_PIN_ONLY: readonly string[] = [OFFICIAL_PIN_MENU_ID]
const NOTHING_EXCLUDED: readonly string[] = []

/**
 * 比较两次归组上下文是否表示同一件事
 *
 * 分组段每次渲染都是新数组，按引用比会让每一行都判定为变过，菜单只消费分组的 id 与名字，因此判定这些字段就够
 */
function sameGrouping(
  a: SessionGroupingContext | undefined,
  b: SessionGroupingContext | undefined,
): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (
    a.workspaceId !== b.workspaceId ||
    a.currentGroupId !== b.currentGroupId ||
    a.onSelectGroup !== b.onSelectGroup ||
    a.buildDragPlan !== b.buildDragPlan
  ) {
    return false
  }
  return sameMenuGroups(a.sections, b.sections)
}

/**
 * 比较两张悬停卡片是否表示同一件事
 *
 * 卡片对象每次渲染新建，`statuses` 又是新数组，因此按内容比，不给卡片是稳定的一种状态
 */
function sameCard(
  a: SessionRowCardInput | undefined,
  b: SessionRowCardInput | undefined,
): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (a.time !== b.time || a.path !== b.path || a.copy !== b.copy) return false
  return sameSessionStatuses(a.statuses ?? [], b.statuses ?? [])
}

/**
 * 行级 memo 的比较器
 *
 * 传进来的都是原语或稳定引用，因此逐格比即可，状态位、归组上下文与卡片按内容比
 * 逐格列出而不是从行那个比较器派生：memo 按结构比对，比较器是唯一无法整体转发的一处
 */
function sameRowItemProps(prev: SessionRowItemProps, next: SessionRowItemProps): boolean {
  return (
    prev.row === next.row &&
    prev.title === next.title &&
    prev.selected === next.selected &&
    prev.time === next.time &&
    sameSessionStatus(prev.status, next.status) &&
    prev.pinned === next.pinned &&
    prev.canPin === next.canPin &&
    prev.clipped === next.clipped &&
    prev.onTogglePin === next.onTogglePin &&
    prev.onOpenSession === next.onOpenSession &&
    prev.onReveal === next.onReveal &&
    prev.official === next.official &&
    prev.forkFollowsSourceGroup === next.forkFollowsSourceGroup &&
    prev.registry === next.registry &&
    prev.menuIcon === next.menuIcon &&
    prev.rowSlots === next.rowSlots &&
    prev.standardHooks === next.standardHooks &&
    prev.dragPlan === next.dragPlan &&
    sameCard(prev.card, next.card) &&
    sameGrouping(prev.grouping, next.grouping)
  )
}

function SessionRowItemView({
  row,
  grouping,
  dragPlan,
  official,
  useSessionAccess,
  forkFollowsSourceGroup,
  card,
  registry,
  menuIcon,
  rowSlots,
  standardHooks,
  ...rowProps
}: SessionRowItemProps): ReactElement {
  const { labels } = useLocale()
  const { dndRowProps } = useDnd()
  // 自有动作也按官方访问 Hook 门控：置顶、双击改名各自问对应的端点，缺省表示不限制
  const pinned = rowProps.pinned === true
  const canTogglePin =
    useSessionAccess === undefined ||
    useSessionAccess(row.id, pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
  const canRename = useSessionAccess === undefined || useSessionAccess(row.id, 'session/rename')
  const [menuOpen, setMenuOpen] = useState(false)
  const [renameDraft, setRenameDraft] = useState<string | null>(null)

  // 新建中的空白会话没有会话可操作：官方对它整条省略号都不渲染
  // 条目在这里就清空，右键路径与行尾按钮才会一起落空——只拦按钮的话右键仍会弹出一份同样的菜单
  //
  // 官方那四项（重命名 / 分叉 / 归档 / 复制 Session ID）由注册表供，本包只拼自己的那几项
  // 置顶项由本包自己造（见 `SessionPinMenuInput` 里那条理由），它排在注册表那段之前
  const ownItems = row.blank
    ? []
    : buildSessionMenuItems({
        grouping:
          grouping === undefined
            ? undefined
            : {
                ...grouping,
                groupLabel: labels.moveToGroup,
                ungroupLabel: labels.ungroup,
              },
      })

  const leadingItems =
    row.blank || rowProps.onTogglePin === undefined || !canTogglePin
      ? []
      : [
          buildSessionPinItem({
            pinned: rowProps.pinned === true,
            canPin: rowProps.canPin !== false,
            pinLabel: official.labels.pinSession,
            unpinLabel: official.labels.unpinSession,
          }),
        ]

  /**
   * 菜单选中项的分派
   *
   * 行内 `...` 菜单与右键菜单共用它：右键是行尾操作位的捷径，同一个 id 必须落到同一件事上
   *
   * 本包的置顶项落到行的切换回调上，归组项落到归组上下文
   * 分叉项只在开关打开时要由本包执行：官方的分叉入口在回调里看不到子会话 id，而落位正需要它
   * 其余官方条目由注册表自己执行
   */
  const ownSelect = (id: string): void => {
    if (id === SESSION_PIN_ITEM) {
      if (rowProps.onTogglePin !== undefined) rowProps.onTogglePin(row.id)
      return
    }
    if (id === OFFICIAL_FORK_MENU_ID) {
      // 开关关着时这一支到不了：那时这项交给注册表执行
      official.forkSession(row.id)
      return
    }
    if (grouping !== undefined) grouping.onSelectGroup(grouping.workspaceId, row.id, id)
  }

  // 注册表那段条目由注册表执行，本包自己的那几个 id 交给 ownSelect
  // 官方那条置顶按投影后的 id 排掉：它不认本包的上限，本包那一项因此在 leadingItems 里
  // 分叉项不排掉而是在原位接管（仅开关打开时）：官方那一项的位置、文案与字形都对，只是执行权要收回来
  const sessionMenu = useRowMenu(
    registry,
    menuIcon,
    sessionTarget(row.id, row.title),
    ownItems,
    rowProps.onTogglePin === undefined ? NOTHING_EXCLUDED : OFFICIAL_PIN_ONLY,
    leadingItems,
    forkFollowsSourceGroup ? INTERCEPTED_MENU_IDS : NOTHING_INTERCEPTED,
  )
  const items = row.blank ? [] : sessionMenu.items

  const select = (id: string): void => {
    setMenuOpen(false)
    // 先执行再释放：注册表选中时会检查这次解析是否还有效，先释放就点不动了
    sessionMenu.select(id, ownSelect)
    sessionMenu.release()
  }

  // 面板开合时同步解析的生命周期：打开前解析一次，关掉就释放
  const toggleMenu = (): void => {
    sessionMenu.prepare()
    setMenuOpen((open) => !open)
  }

  // 条目要等注册表解析过才有，因此判据不是「眼下有没有条目」而是「这一行能不能有菜单」
  // 它的条目按需解析，第一次右键必须被接住并顺手补齐，否则浏览器会弹出自己的菜单
  // 空白会话没有会话可操作，与官方对它不渲染省略号同一取舍
  const contextMenu = useRowContextMenu({
    items,
    onSelect: select,
    enabled: !row.blank,
    // 两个面板共用同一次解析：右键打开的那次准备同样要在关掉时释放
    // 否则解析一直挂到行被卸载，注册表那边也就一直认为这次解析还有人在用
    onPrepare: sessionMenu.prepare,
    onClose: sessionMenu.release,
  })

  /**
   * 双击标题进重命名
   *
   * 与菜单项落到同一个对话框，因此两条入口不会各说一套
   * 空白会话没有可改的名字，因此不给这个入口
   * 记忆一份：行级 memo 按引用比对 props，每次渲染新建的闭包会让它整行失效
   */
  const renameRequest = useMemo(
    () => (row.blank || !canRename
      ? undefined
      : (): void => {
          setRenameDraft(row.title)
        }),
    [row.blank, row.title, canRename],
  )

  // 两种面板任一开着都算「行上有面板」，卡片与行尾锚点的显隐都据它让位
  const panelOpen = menuOpen || contextMenu.open

  /**
   * 拖拽那几格
   *
   * 记忆一份：这几格含闭包与新建的对象，不记的话每次渲染都是一份新引用
   * 依赖只列真正会变的：会话 id、计划构造器与那三个稳定入口
   *
   * 构造器取归组上下文那一格，没有它时取置顶区单独给的那一格
   * 两处都给不出计划的行仍可拖起：它只写会话载荷、只作复制来源，不启动本包的落点
   * 空白占位行不参与：它只是「准备开始一个新会话」，没有可搬的位置
   */
  const buildPlan = grouping?.buildDragPlan ?? dragPlan
  const drag = useRowDragging()
  const dnd = useMemo(
    () =>
      row.blank
        ? null
        : dndRowProps(row.id, buildPlan === undefined ? undefined : () => buildPlan(row.id)),
    [dndRowProps, buildPlan, row.blank, row.id],
  )
  const dragProps = useMemo(() => {
    if (dnd === null) return {}
    return {
      draggable: dnd.draggable,
      ...(dnd.rowId === undefined ? {} : { rowIdAttribute: rowIdProps(dnd.rowId) }),
      onDragStart: (event: DragStartEvent) => {
        dnd.onDragStart(event)
        drag.onDragStart(event)
      },
      onDragEnd: () => {
        drag.onDragEnd()
        dnd.onDragEnd()
      },
    }
  }, [dnd, drag.onDragStart, drag.onDragEnd])

  const shownTitle =
    rowProps.title === null
      ? labels.newSession
      : rowProps.title === ''
        ? labels.untitled
        : rowProps.title
  // 条目要等打开才解析，因此不能只看眼下有几条：那样第一条右键都点不到
  // 空白会话没有会话可操作，官方对它整条省略号都不渲染，因此它也不靠注册表撑起入口
  const hasMenu = !row.blank

  /**
   * 行尾那组悬停按钮：别的插件注册进行尾操作位的按钮挂在这里，排在省略号之后
   *
   * 官方那枚置顶按 {@link OFFICIAL_PIN_SLOT_ID} 排掉，因为它只看官方自己的置顶集合
   * 它不认本包的置顶上限，留两枚就成了一枚守住上限、另一枚绕过它
   * 没有置顶入口的行（空白会话）不排，那一格原样交给占用者
   */
  const rowActions = row.blank
    ? undefined
    : rowSlots.render(
        ROW_SLOTS.action,
        { sessionId: row.id },
        standardHooks,
        rowProps.onTogglePin === undefined ? [] : [OFFICIAL_PIN_SLOT_ID],
      )

  const line = (
    <SessionRowView
      {...rowProps}
      sessionId={row.id}
      // 拖拽那几格整体交给行外壳：它渲染行元素，本组件只按「有没有分组可归」决定给不给
      {...dragProps}
      dragging={drag.dragging}
      // 面板开合下发给行：置顶区靠行上的标记判断浮出要不要留住（两种面板都 portal 到 body）
      panelOpen={panelOpen}
      onContextMenu={contextMenu.onContextMenu}
      // 双击标题是重命名的第二个入口，与菜单项落到同一个对话框
      onRenameRequest={renameRequest}
      onTogglePin={canTogglePin ? rowProps.onTogglePin : undefined}
      // 行首与行尾的占用者：空白会话那两格本来就是空的，不挂
      leadingSlot={row.blank ? undefined : rowSlots.render(ROW_SLOTS.leading, { sessionId: row.id }, standardHooks)}
      trailingSlot={row.blank ? undefined : rowSlots.render(ROW_SLOTS.trailing, { sessionId: row.id }, standardHooks)}
      quickActions={rowActions}
      action={
        hasMenu ? (
          <Menu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            onSelect={select}
            // portal 进 document.body：本区域的列表容器 overflow 裁剪会把就近渲染的菜单裁掉
            // 二级面板的方向由区域挂在 body 上的翻转标记控制（见 useFlipMarker），这里不感知宿主差异
            portal
            closeOnPointerLeave
            // 面板被 portal 出去后不在本包的 DOM 子树里，官方为此留了这一个样式钩子
            // 本包借它修二级面板的底色（见 `menus.module.css` 的 `.menuList`）
            listClassName={menusStyles.menuList}
            anchor={
              <button
                type="button"
                className={rowsStyles.rowAction}
                aria-label={labels.sessionActions(shownTitle)}
                // 面板开着时行要留住这一格：锚点只靠 :hover 显示，指针一旦移开按钮就会消失
                // 样式按这个属性选档，不再另给行挂一个开合标记
                aria-expanded={menuOpen}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleMenu()
                }}
              >
                <IconEllipsisOutlineRegular />
              </button>
            }
            items={items}
          />
        ) : undefined
      }
    />
  )


  return (
    <>
      {/* 卡片只包住行本身：右键面板与重命名对话框都是行外的浮层，包进去会多出两个子节点 */}
      {card === undefined ? (
        line
      ) : (
        <HoverCard
          anchor={line}
          content={
            <SessionHoverContent
              title={shownTitle}
              path={card.path}
              time={card.time}
              statuses={card.statuses ?? (rowProps.status === undefined ? [] : [rowProps.status])}
              // 悬停卡片里时间与状态之间那一段，由占用者自己决定要不要画
              extra={rowSlots.render(ROW_SLOTS.hover, { sessionId: row.id }, standardHooks)}
            />
          }
          // 行内 `...` 菜单与行右键菜单开着时都让位，否则同一处会叠两层浮层
          disabled={panelOpen}
          copyText={card.copy}
          copyLabel={labels.hover.copy}
          copiedLabel={labels.hover.copied}
        />
      )}
      {contextMenu.menu}
      {renameDraft === null ? null : (
        <NameDialog
          title={official.labels.renameTitle}
          value={renameDraft}
          placeholder={official.labels.sessionNamePrompt}
          confirmLabel={official.labels.rename}
          confirmDisabled={renameDraft.trim() === ''}
          onValueChange={setRenameDraft}
          onConfirm={() => {
            const title = renameDraft.trim()
            if (title === '') return
            setRenameDraft(null)
            void official.renameSession(row.id, title)
          }}
          onClose={() => setRenameDraft(null)}
        />
      )}
    </>
  )
}

/**
 * 裹上 memo 的会话行条目
 *
 * 流式期间每次活动都会重渲染整片区域，未变的行若跟着重算，长列表就会在每次活动时付出与行数成正比的代价，主线程因此被整段占住
 * memo 挂在这一层而不是行外壳那一层：卡片与菜单都在这一层，行外壳只是被它渲染的子树，外层挡下就够
 */
export const SessionRowItem = memo(SessionRowItemView, sameRowItemProps)
