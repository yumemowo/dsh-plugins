/**
 * 会话行外壳：状态指示器、标题、最近更新时间与可选的行尾操作位
 *
 * 行首的状态指示器不占行内流，它绝对定位在行的左侧，空闲时不渲染
 * 因此标题的位置与状态无关，不会因为出现一个点而位移
 * 两种样式由 `indicator` 选定，一个是官方 `StateDot`，一个是色条，两者占同一处、同一尺寸域
 * 行上的 `data-wg-state` 供样式表给「运行中 / 待交互」两态上底色，完成与空闲共用默认背景
 *
 * 行尾在操作位之前放官方风格的相对时间，悬停时让位给操作位（与官方同为 CSS 切换）
 * `action` 缺省时不渲染行尾操作位——未分组桶里的会话不属于任何工作区，没有可用的归组操作
 *
 * 状态位与相对时间由调用方算好传进来，两者都必须是内容稳定的值（时间文案的精度是分钟级）
 * 因此既能参与行级 memo 的比对，又能在任何一次区域重渲染时刷新
 * 不要在行内按渲染当刻取时间：被 memo 挡下的行不会重算，文案会停住
 *
 * `reveal` 为真的那一行在挂载后把自己滚进可视区并回报一次（官方 `SessionNodeItem` 的 `onReveal` 就是这条路径）
 * 从搜索结果打开一条会话时，列表要自动滚到它所在的那一行
 *
 * 本组件只有「一行长什么样」这件事：菜单与悬停卡片由组装它的 `SessionRowItem` 负责
 */
import { memo, useEffect, useRef } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { IconPinFillRegular, IconPinOutlineRegular, StateDot } from '../runtime.ts'
import { RowHeadShell } from './components/RowHeadShell.tsx'
import { sameSessionStatus } from '../data/status.ts'
import { useLocale } from '../hooks/useLocale.ts'
import { useLocalViewOptions } from '../hooks/useLocalViewOptions.ts'
import { useHoverMarquee } from '../hooks/useHoverMarquee.ts'
import type { DragStartEvent } from '../hooks/useDnd.ts'
import type { RowContextMenuEvent } from './components/RowContextMenu.tsx'
import type { SessionStatus } from '../data/status.ts'
import styles from './components/rows.module.css'
import clsx from 'clsx'

export interface SessionRowViewProps {
  /** 本行对应的会话 id */
  sessionId: string
  /**
   * 行上显示的标题
   *
   * 传 null 表示这是一条新建中的空白会话，标题取语言包的固定名
   */
  title: string | null
  selected: boolean
  /** 该行要显示的状态，空闲时为 undefined，那时整枚指示器都不渲染 */
  status?: SessionStatus | undefined
  /** 行尾相对时间文案，缺省表示不显示（新建中的空白行与「未分组」桶） */
  time?: string | undefined
  /** 行尾操作位，缺省表示该行没有任何可用操作（如未分组桶里的会话） */
  action?: ReactNode
  /**
   * 行首那个状态位里要追加的内容
   *
   * 官方 `sidebar.session.row.leading` 的占用者挂在这里：那一格只在行自身的主状态是空闲时交给它
   * 缺省表示这一格没有占用者
   */
  leadingSlot?: ReactNode
  /** 行尾时间与图钉之间的图标位，官方 `sidebar.session.row.trailing` 的占用者挂在这里 */
  trailingSlot?: ReactNode
  /**
   * 行尾操作位里、`...` 之后的悬停按钮
   *
   * 官方 `sidebar.workspaces.session.row.action` 的占用者挂在这里，与 `...` 同一格展开
   * 缺省表示这一格没有占用者
   */
  quickActions?: ReactNode
  /**
   * 行右键处理，缺省表示该行没有右键菜单，右键保持浏览器默认行为
   *
   * 通过 props 下发而不是在行内自建：菜单条目与分派都属于「这一行有哪些操作」，由持有菜单的组件决定
   * 本组件只管把事件接上
   */
  onContextMenu?: ((event: RowContextMenuEvent) => void) | undefined
  /**
   * 打开会话
   *
   * 传动作本身而不是绑好 id 的闭包：绑好的闭包每次渲染都是新引用，行级 memo 因此永远判定为变过
   */
  onOpenSession: (sessionId: string) => void
  /**
   * 双击标题请求重命名
   *
   * 缺省表示这一行不改名（新建中的空白行、宿主没提供官方会话服务）
   * 同样传动作本身，id 与当前标题由行在组件内绑上去
   */
  onRenameRequest?: ((sessionId: string, currentTitle: string) => void) | undefined
  /**
   * 请求把这一行滚进可视区
   *
   * 只在从搜索结果打开会话时下发，缺省表示这一行没有待揭示的请求
   */
  onReveal?: (() => void) | undefined
  /**
   * 该行是否已置顶
   *
   * 已置顶时静止格里多一枚只读图钉标记，它随静止格一起让位给操作位
   */
  pinned?: boolean | undefined
  /**
   * 是否还能新增置顶
   *
   * 达到上限时未置顶行的图钉转禁用态——上限只拦新增，已置顶的照常可以取消
   * 缺省表示不涉及上限
   */
  canPin?: boolean | undefined
  /** 切换这一行的置顶，缺省表示该行不提供置顶入口（操作位里因此没有那一枚） */
  onTogglePin?: ((sessionId: string) => void) | undefined
  /**
   * 该行是否被容器裁在高度之外
   *
   * 交给样式表收起可见性
   * 被裁掉的行仍然留在文档里（收回方向的动画要有东西可收），但不可以被 Tab 聚焦到看不见的位置
   * 缺省表示不涉及裁剪
   */
  clipped?: boolean | undefined
  /**
   * 这一行上是否有面板开着（行内 `...` 菜单或右键菜单）
   *
   * 两种面板都 portal 到 body，行外面看不到它们，置顶区借这一格判断「指针是不是还在预览区附近」
   * 面板开着时它不能收回（见 PinnedSection 样式表里那条 `:has` 规则）
   * 缺省表示该行不涉及面板
   */
  panelOpen?: boolean | undefined
  /**
   * 这一行是否正被拖动
   *
   * 画淡由行自己置：整条拖拽路径零次 React 重渲染，画淡只影响这一行，它是唯一一处付得起重渲染的地方
   */
  dragging?: boolean | undefined
  /**
   * 拖起这一行
   *
   * 与 `onContextMenu` 同理，由持有分组上下文的组件下发
   */
  onDragStart?: ((event: DragStartEvent) => void) | undefined
  /** 拖拽结束（放开或取消），清掉画淡与手势层的监听 */
  onDragEnd?: (() => void) | undefined
  /**
   * 这一行是否可以拖起
   *
   * 缺省表示不可拖：平铺列表与「未分组」桶里的行没有可落的容器，空白占位行也没有可搬的位置
   */
  draggable?: boolean | undefined
  /**
   * 参照行 id 写到元素上的那个属性
   *
   * 可作 before / after 参照物的行才有，缺省表示这一行不做参照物（平铺列表与空白占位行）
   * 与行上的 `draggable` 同生共死，因此两者一起判等，不必逐格比它内部那个键
   */
  rowIdAttribute?: Record<string, string> | undefined
}

/**
 * 一组状态对应的颜色色阶
 *
 * 运行与待交互各有自己的语义词，完成与空闲共用同一个中性色
 * 完成那次提醒已经由指示器的绿色表达
 */
function StatusIndicator({ status }: { status: SessionStatus }): ReactElement {
  const { indicator } = useLocalViewOptions()
  return (
    <span className={styles.indicator} data-wg-state={status.state} role="img" aria-label={status.label}>
      {indicator === 'bar' ? (
        <span className={styles.indicatorBar} />
      ) : (
        <StateDot state={status.state} />
      )}
    </span>
  )
}

function SessionRowViewImpl({
  sessionId,
  title,
  selected,
  status,
  time,
  action,
  leadingSlot,
  trailingSlot,
  quickActions,
  pinned = false,
  canPin = true,
  clipped = false,
  panelOpen = false,
  dragging = false,
  draggable = false,
  rowIdAttribute,
  onTogglePin,
  onContextMenu,
  onDragStart,
  onDragEnd,
  onOpenSession,
  onRenameRequest,
  onReveal,
}: SessionRowViewProps): ReactElement {
  const { labels } = useLocale()
  const open = () => onOpenSession(sessionId)
  const rowRef = useRef<HTMLDivElement | null>(null)
  // 空白会话显示「新会话」固定名，有内容但没有存储标题的会话显示「未命名」，不再回落到目录名或 id
  const shownTitle =
    title === null ? labels.newSession : title === '' ? labels.untitled : title
  // macOS 上「点进来那一击」不会送达，紧接着那一次按下已经是 detail 2 并直接触发 dblclick
  // 因此要求这扇窗口失焦以来先有过一次 detail 1 的按下，否则只是把一个后台窗口点到前面就进了改名
  const renameArmed = useRef(false)
  const disarmRename = useRef(() => {
    renameArmed.current = false
  }).current
  // 标题被格子裁掉时指针停在行上把它挪出来看全，行菜单开着时保持移出，指针移到面板上也不算离开
  const titleRef = useRef<HTMLSpanElement | null>(null)
  const marquee = useHoverMarquee(titleRef, { hold: panelOpen })

  // 挂载后把自己滚进可视区，并立刻回报一次：请求方要在收到回报后清掉标记，否则该行会在后续每次重新挂载时再滚一次
  useEffect(() => {
    if (onReveal === undefined) return
    rowRef.current?.scrollIntoView({ block: 'nearest' })
    onReveal()
  }, [onReveal])

  // 已置顶的只读标记：静止时与相对时间同处行尾，与官方 .pinIndicator 同形同尺寸域
  // 它不是入口，切换那件事在操作位里那一枚上，两者因此不会同时可见
  const pinMark = pinned ? (
    <span className={styles.rowPinMark} role="img" aria-label={labels.pinned.mark}>
      <IconPinFillRegular size={14} />
    </span>
  ) : null

  const pinButton =
    onTogglePin === undefined ? null : (
      <button
        type="button"
        className={styles.rowPin}
        // 上限只拦新增：已置顶的行永远可以点它取消，因此禁用判据只看「未置顶且到上限」
        disabled={!pinned && !canPin}
        aria-pressed={pinned}
        aria-label={pinned ? labels.pinned.unpin(shownTitle) : labels.pinned.pin(shownTitle)}
        onClick={(event) => {
          // 行本身也可点，不拦住就会连带打开会话
          event.stopPropagation()
          onTogglePin(sessionId)
        }}
      >
        {pinned ? <IconPinFillRegular size={14} /> : <IconPinOutlineRegular size={14} />}
      </button>
    )

  // 静止态那一格：相对时间、行尾图标位与已置顶标记，三者由同一个容器按 6px 排开
  // 官方 .rowResting 就是这一格，悬停时整格让位给操作位
  // 一格内容都没有时整格不渲染，不留一个空盒占着那 6px
  const restingContent = (
    <>
      {status?.trailingLabel !== undefined ? (
        <span className={styles.rowTime} aria-hidden="true">{status.trailingLabel}</span>
      ) : time === undefined ? null : (
        <span className={styles.rowTime}>{time}</span>
      )}
      {trailingSlot}
      {pinMark}
    </>
  )
  const resting =
    time === undefined && status?.trailingLabel === undefined && trailingSlot === undefined && pinMark === null
      ? null
      : <span className={styles.rowResting}>{restingContent}</span>

  // 操作位与 `...` 同一格展开：占用者的按钮与本包的图钉排在它之后，悬停时一起浮现
  const actionSlot =
    action === undefined && quickActions === undefined && pinButton === null ? null : (
      <span className={styles.rowActionSlot} onClick={(event) => event.stopPropagation()}>
        {action}
        {quickActions}
        {pinButton}
      </span>
    )

  // 行是一条带（外层）与一颗药丸（内层）：带承担与上一行之间的间距，指针落在哪一像素都归属于某一行
  // 菜单开合标记、悬停卡片都由组装它的 SessionRowItem 负责
  return (
    <RowHeadShell
      elementRef={rowRef}
      className={styles.row}
      dragging={dragging}
      activate={open}
      onContextMenu={onContextMenu}
      menu={null}
      // 可作 before / after 参照物的行把自己那一格 id 写在元素上，命中层据此认出参照行
      rowAttribute={rowIdAttribute}
      // 会话行是自己拼的那几格：归组那个落点不需要排序计划，因此可拖与排序计划无关
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      // 状态色底与选中加深都由样式表按它选档，行组件不感知配色
      // 面板开合标在行自己身上：置顶区用 `:has()` 从段里反向读它，真值因此只有行上这一处
      dataProps={{
        'data-wg-state': status?.state ?? 'idle',
        'data-wg-clipped': clipped ? '' : undefined,
        'data-wg-panel-open': panelOpen ? '' : undefined,
      }}
      // 跑马灯由行的指针进出驱动：标题自己裁掉超出的部分，进入时逐帧挪出来
      onPointerEnter={marquee.onPointerEnter}
      onPointerLeave={marquee.onPointerLeave}
    >
      <span className={clsx(styles.rowSurface, selected && styles.rowSelected)}>
        {/* 行首那一格：有主状态时画状态位，空闲时才让给占用者，与官方同一条取舍，两者不共享同一格 */}
        {status ? <StatusIndicator status={status} /> : leadingSlot}
        <span
          ref={titleRef}
          className={styles.rowTitle}
          onMouseDown={(event) => {
            if (event.detail !== 1) return
            renameArmed.current = true
            // 同一个函数与同一组选项：重复的按下只多挂一个监听，不会累积
            window.addEventListener('blur', disarmRename, { once: true })
          }}
          onDoubleClick={onRenameRequest === undefined
            ? undefined
            : (event) => {
              // 双击那一下不再往上冒：行自己的单击是「打开会话」，改名不该顺带把它打开
              event.stopPropagation()
              if (!renameArmed.current) return
              renameArmed.current = false
              onRenameRequest(sessionId, title ?? '')
            }}
        >
          {shownTitle}
        </span>
        {/* 待交互的语义已由行首指示器承担，静止格那一份重复它，因此对读屏隐藏（见上面 .rowTime） */}
        {resting}
        {/* 操作位：省略号、占用者的按钮，以及本包的图钉 */}
        {actionSlot}
      </span>
    </RowHeadShell>
  )
}

/**
 * 行级 memo 的比较器
 *
 * 传进来的都是原语或内容稳定的值，因此逐格比即可
 * 状态位每次渲染都是新对象，按引用比会让每一行都判定为变过，因此那一格按内容比
 */
function sameRowViewProps(prev: SessionRowViewProps, next: SessionRowViewProps): boolean {
  return (
    prev.sessionId === next.sessionId &&
    prev.title === next.title &&
    prev.selected === next.selected &&
    prev.time === next.time &&
    prev.leadingSlot === next.leadingSlot &&
    prev.trailingSlot === next.trailingSlot &&
    prev.quickActions === next.quickActions &&
    sameSessionStatus(prev.status, next.status) &&
    prev.pinned === next.pinned &&
    prev.canPin === next.canPin &&
    prev.clipped === next.clipped &&
    prev.panelOpen === next.panelOpen &&
    prev.dragging === next.dragging &&
    prev.draggable === next.draggable &&
    prev.rowIdAttribute === next.rowIdAttribute &&
    prev.onDragStart === next.onDragStart &&
    prev.onDragEnd === next.onDragEnd &&
    prev.onTogglePin === next.onTogglePin &&
    prev.action === next.action &&
    prev.onContextMenu === next.onContextMenu &&
    prev.onOpenSession === next.onOpenSession &&
    prev.onReveal === next.onReveal
  )
}

/**
 * 裹上 memo 的会话行
 *
 * 流式期间每次活动都会重渲染整片区域，未变的行若跟着重算
 * 长列表就会在每次活动时付出与行数成正比的代价
 */
export const SessionRowView = memo(SessionRowViewImpl, sameRowViewProps)
