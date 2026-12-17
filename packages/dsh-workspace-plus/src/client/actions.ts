/**
 * 区域所需的宿主数据与动作契约
 *
 * 数据走 shell 注入的全局 hook，动作与文案由插件入口闭合而成，因此区域组件不依赖 `ctx`
 * 既能渲染进 `sidebar.workspaces` 插槽，也能被对照模式挂进右侧栏 tab
 */
import type { ComponentType, ReactNode } from 'react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceListPhase, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceGroupsSnapshot } from './remote.ts'
import type { RootEntryAddress } from '../rootEntry.ts'
import type { HostInfo } from './hostInfo.ts'
import type { GroupChoice } from './data/types.ts'
import type { OfficialAddLabels, OfficialSessionLabels, SidebarTranslate, WorkspaceTranslate } from './official.ts'
import type { NoticeHandle } from './notice.ts'
import type { CopyId } from './copyId.ts'
import type { MenuRegistryFace } from './menuRegistry.ts'
import type { RowSlotFace } from './rowSlots.ts'

/** 一次归档尝试的结果，供界面决定提示哪种文案 */
export type ArchiveOutcome =
  | { readonly kind: 'archived'; readonly count: number }
  | { readonly kind: 'active'; readonly count: number }
  | { readonly kind: 'failed' }

/** 工作区状态快照里区域用到的部分 */
export interface WorkspaceState {
  items: readonly WorkspaceView[]
  archivedSessionIds: readonly string[]
  /** 注册表全局的置顶集合，最近置顶在最前 */
  pinnedSessionIds: readonly string[]
  /**
   * 工作区列表的到达阶段
   *
   * `pending` 期间 `items` 还是空的，据它清理浏览器本地记录会清空用户的全部记录
   */
  phase: WorkspaceListPhase
}

/**
 * 官方 `sidebar.workspaces.directoryFlow` 洞的占用者面
 *
 * 官方 ui-workspace 声明了这个子洞（single 类型），目录选择器插件的浏览器半边注册进它
 * `-native` 是驱动 OS 选择器的无渲染占用者，`-browse` 是应用内浏览对话框
 * 本包接替父插槽后那条注册仍在 ledger 里，洞的声明与占用者因此都还在
 * 可以直接借用官方的整段 picking 交互，而不是自己再实现一遍
 */
export interface DirectoryFlowOccupant {
  /** 占用者组件，除 owner 会话外还接收下面那份 inject 面 */
  component: ComponentType<DirectoryFlowOwner>
  /**
   * 占用者自己的 inject 面
   *
   * 随 props 一起交给它，与渲染器给插槽注册项传播 inject 的做法一致：
   * native 那份读 `pick`
   * browse 那份读 `listDirectory` / `createDirectory` 与自己的 `t`
   * 占用者因此不需要知道自己被谁渲染
   */
  inject: () => Record<string, unknown>
}

/**
 * directoryFlow 洞的占用者读数
 *
 * 渲染器会把注册项的 inject 结果缓存整个注册生命周期，所以这里是函数而不是值
 * 而目录选择器插件的加载顺序不受本包约束，延迟到渲染期读才拿得到在场的占用者
 */
export type DirectoryFlowResolver = () => DirectoryFlowOccupant | undefined

/**
 * directoryFlow 洞的 owner 会话：一次 picking 请求与一个结果
 *
 * 与官方 `DirectoryFlowOwnerProps` 同形，占用者按这套 props 渲染
 */
export interface DirectoryFlowOwner {
  /** 为真表示请求了一次 picking 交互，翻回 false 即撤回请求 */
  open: boolean
  /** 为真表示 owner 正在采纳选中的路径，占用者据此禁用提交入口 */
  busy: boolean
  /** 用户选中了一个目录（宿主绝对路径） */
  onPicked: (path: string) => void
  /** 用户放弃了这次交互 */
  onCancel: () => void
  /** 交互本身失败（选择器缺失、列目录被拒） */
  onError: (message: string) => void
}

/** 侧边栏 shell 注入的全局数据 hook */
export interface RegionDataHooks {
  /**
   * 渲染一个已注册的工厂插槽
   *
   * 渲染器把它作为标准 prop 交给每个插槽组件，不声明在 inject 面里
   * 目录选择器的占用者（`directoryFlow` 洞）与行级子插槽占用者都按这个名字调用它
   * 缺席时这类占用者会直接抛错，整片区域随之崩溃退位
   */
  renderFactorySlot?: RenderFactorySlot | undefined
  /** 全局工作区快照选择器，归档集合与工作区行来自同一份快照 */
  useWorkspaces: (selector: (state: WorkspaceState) => unknown) => unknown
  /** 全局会话列表选择器 */
  useSessions: (selector: (state: SessionListState) => unknown) => unknown
  /**
   * 会话级统一状态快照选择器
   *
   * 待交互、运行与完成提醒都在这一份快照里，不能从会话摘要里推
   */
  useSessionStatus: (selector: (state: SessionStatusSnapshot) => unknown) => unknown
  /**
   * directoryFlow 洞是否被占用
   *
   * 目录选择器插件的加载顺序不受本包约束，入口按钮要跟着它出现，因此占用与否必须可订阅
   * 与官方 `DirectoryPickingInjected` 同一套做法：源放在 inject 面的 `hooks` 隔间里，由渲染器绑成这个选择器
   */
  useDirectoryFlow: (selector: (occupied: boolean) => unknown) => unknown
  /**
   * 宿主固定事实（home 目录）的选择器
   *
   * 工作区悬停卡片要像官方一样把 home 下的路径缩写成 `~`
   * 与官方 `WorkspaceBrowserInjected` 的 `hostInfo` 同一个源 —— `ctx.remote.$host`
   * 连接重置时重新读，同样经 inject 面的 `hooks` 隔间绑成选择器
   */
  useHostInfo: (selector: (info: HostInfo) => unknown) => unknown
  /**
   * 当前对端能不能对这个会话调某个动作
   *
   * 官方行内的归档与置顶按钮、双击改名都先用它问一次
   * 本包把行级子插槽的占用者渲染出来时，要把这份标准 hook 一并交给它们，否则占用者拿到 undefined 就会崩
   * 缺省表示宿主没装 ui-session，那时占用者自己会退化
   */
  useSessionAccess?: ((sessionId: string, action: string) => boolean) | undefined
  /**
   * 一个会话当前被几方持有
   *
   * 与 {@link useSessionAccess} 同属渲染器的全局标准 hook，占用者可能要用
   */
  useSessionRetainInfo?: ((selector: (info: unknown) => unknown) => unknown) | undefined
  /**
   * 当前选中的主面板
   *
   * 全局面板活跃时会话行不再是当前视图，官方因此把当前会话的选中态收起
   * 缺省表示宿主没装 ui-layout，此时按会话选中照常显示
   */
  usePanelInfo?: ((selector: (info: { activePanelId: unknown }) => unknown) => unknown) | undefined
  /**
   * 当前对端能不能对这个工作区调某个动作
   *
   * 与 {@link useSessionAccess} 同属渲染器的全局标准 hook，用于门控行内新建、重命名、删除与排序
   * 缺省表示宿主没装相关服务，此时不额外限制
   */
  useWorkspaceAccess?: ((workspaceId: string, action: string) => boolean) | undefined
}

/** 区域组件需要的动作 */
export interface RegionActions {
  /**
   * 归档一个工作区内的全部未归档会话
   *
   * 走官方工作区控制器的 `archiveAllSessions`：任一会话有活动工作时整体拒绝，不写入
   */
  archiveWorkspaceSessions: (workspaceId: string) => Promise<ArchiveOutcome>
  /**
   * 归档一组会话
   *
   * 官方只有按工作区的原子批量 `archiveAllSessions` 与单条的 `archiveSession`
   * 分组可能只是工作区的一部分，这里逐条调用 `archiveSession`
   */
  archiveGroupSessions: (sessionIds: readonly string[]) => Promise<ArchiveOutcome>
  /**
   * 打开一个会话
   */
  openSession: (sessionId: string) => void
  /**
   * 在指定工作区开一个新会话
   *
   * 走官方导航服务的 `openWorkspace`，它复用该工作区已有的空白会话，没有才新建并把它选中打开
   * 后发的新建请求会取代先发的
   *
   * 返回会话 id 而不是空，是因为调用方要在建好之后把它摆到本次创建指定的位置（分组内或未分组）
   * 归组走既有的 `moveSession`，不另造「在分组内建会话」的宿主接口
   * 返回 undefined 表示这次导航已被更晚的一次取代，会话虽已建好但不打开，调用方因此也不摆位置
   * @param workspaceId - 新会话所属工作区
   * @returns 新建或复用的会话 id，被取代时为 undefined
   */
  startSession: (workspaceId: string) => Promise<string | undefined>
  /** 读取分组快照 */
  loadGroups: () => Promise<WorkspaceGroupsSnapshot>
  /**
   * 订阅数据面可 reload 的时刻，返回反注册函数
   *
   * 本包 remote 命名空间挂载完成与官方 `connection/reset` 都会触发，可能触发多次
   * @param listener - 可 reload 时调用
   * @returns 反注册函数
   */
  onReady: (listener: () => void) => () => void
  /** 在工作区下新建会话分组，返回替换用的完整快照 */
  createGroup: (workspaceId: string, name: string) => Promise<WorkspaceGroupsSnapshot>
  /** 重命名会话分组，返回替换用的完整快照 */
  renameGroup: (workspaceId: string, groupId: string, name: string) => Promise<WorkspaceGroupsSnapshot>
  /** 删除会话分组，组内会话回到未归组，返回替换用的完整快照 */
  deleteGroup: (workspaceId: string, groupId: string) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 把会话移入分组，空串表示移出分组
   *
   * 返回替换用的完整快照，而不是让调用方再拉一次，宿主每个变更方法本来就回整份快照（见宿主 `service.ts`）
   * 直接采用它既少一次往返，也让「摆位置」与「本地状态反映新位置」之间没有空档
   */
  moveSession: (
    workspaceId: string,
    sessionId: string,
    groupId: GroupChoice,
  ) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 写某一段的手动顺序
   *
   * 顺序是该段成员的完整名单，缺成员由渲染侧按默认序接在后面
   */
  setSegmentOrder: (key: string, order: readonly string[]) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 把一个会话分组挪到同工作区的另一个分组之前
   *
   * `beforeGroupId` 为 undefined 表示挪到末尾
   * 锚点资格由宿主复核，锚点已不是同层成员时按无操作返回整份快照
   */
  moveGroupBefore: (
    workspaceId: string,
    groupId: string,
    beforeGroupId: string | undefined,
  ) => Promise<WorkspaceGroupsSnapshot>
  /** 在根节点新建工作区分组，返回替换用的完整快照 */
  createVirtualWorkspace: (name: string) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 把一个工作区分组挪到根节点的另一个分组之前
   *
   * `beforeGroupId` 为 undefined 表示挪到末尾，资格复核同 {@link RegionActions.moveGroupBefore}
   */
  moveVirtualWorkspaceBefore: (
    groupId: string,
    beforeGroupId: string | undefined,
  ) => Promise<WorkspaceGroupsSnapshot>
  /** 重命名工作区分组，返回替换用的完整快照 */
  renameVirtualWorkspace: (groupId: string, name: string) => Promise<WorkspaceGroupsSnapshot>
  /** 删除工作区分组，组内工作区回到未归组，返回替换用的完整快照 */
  deleteVirtualWorkspace: (groupId: string) => Promise<WorkspaceGroupsSnapshot>
  /** 把工作区移入分组，空串表示移出分组 */
  moveWorkspace: (workspaceId: string, groupId: GroupChoice) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 把若干工作区放进某个工作区的会话分组，作为该分组下的子工作区
   *
   * 收一批 id，把工作区移进分组时，它名下的子工作区要一并跟随，否则层级会在分组边界上断开
   * 这批 id 由客户端按 cwd 路径算出——宿主只看得到 id，看不到路径
   */
  nestWorkspaces: (
    workspaceIds: readonly string[],
    parentWorkspaceId: string,
    groupId: string,
  ) => Promise<WorkspaceGroupsSnapshot>
  /** 解除这些工作区的嵌套归属，它们退回按 cwd 路径推导的位置 */
  unnestWorkspaces: (workspaceIds: readonly string[]) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 开关按子工作区渲染
   *
   * 关闭时宿主把所有已落盘的归属一并清空，因此调用方拿到的那份快照里 `nesting` 已经空了
   */
  setNested: (enabled: boolean) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 把一个工作区从所有工作区分组里摘除
   *
   * 删除工作区时调用，工作区没了，它留下的归属记录再也不会被渲染
   */
  forgetWorkspace: (workspaceId: string) => Promise<WorkspaceGroupsSnapshot>
  /** 聚焦一个根节点条目，并把它记入最近使用 */
  focusEntry: (address: RootEntryAddress) => Promise<WorkspaceGroupsSnapshot>
  /** 切换一个根节点条目的置顶，置顶与取消置顶是同一个方法 */
  togglePinned: (address: RootEntryAddress) => Promise<WorkspaceGroupsSnapshot>
  /**
   * 置顶一个会话，或取消它的置顶
   *
   * 走官方工作区控制器的 `pinSession` / `unpinSession`，不另造 RPC
   * 置顶集合归官方注册表，本包只负责渲染与上限判断
   *
   * 官方这两个方法回 void，新集合经官方快照的推送到达（本包已经从同一份快照里读 `pinnedSessionIds`）
   * @param sessionId - 目标会话
   * @param pinned - 目标状态，true 表示置顶
   */
  setSessionPinned: (sessionId: string, pinned: boolean) => Promise<void>
  /**
   * 把一个工作区挪到注册表里的另一个工作区之前
   *
   * 走官方工作区控制器的 `insertBefore`，不另造 RPC
   * 工作区类段落的顺序唯一来自注册表序，组内换位、同层子工作区换位与根节点平铺段换位都落到这一格
   * 官方这个方法自带乐观更新与对账，返回值不接，顺序由官方快照的推送到达
   *
   * @param beforeWorkspaceId - 锚点工作区，undefined 表示挪到注册表末尾
   */
  insertWorkspaceBefore: (workspaceId: string, beforeWorkspaceId: string | undefined) => Promise<void>
  /**
   * 操作结果的通知源
   *
   * 复制与归档的结果都写进它，提示那一处直接订阅它并在消失时调 `dismiss`
   * 全区域只此一份，因此同一时刻至多只有一条提示
   */
  notice: NoticeHandle
  /** 把一个标识写进剪贴板，并按成败写一条提示 */
  copyId: CopyId
  /** 重命名工作区 */
  renameWorkspace: (workspaceId: string, title: string) => Promise<void>
  /** 删除工作区注册，文件夹与会话记录保留 */
  deleteWorkspace: (workspaceId: string) => Promise<void>
  /**
   * 搜索结果的条数上限
   *
   * 取官方会话控制器上的 `searchResultLimit`，它是 `session.search` 线上响应契约固定下来的同一个数
   * 本包的结果虽然全部来自本地，也照它截断，界面因此与官方一致
   */
  searchResultLimit: number
  /**
   * 官方 `workspace` 命名空间的翻译函数
   *
   * 由插件入口 `locale.bind('workspace')` 得到。绑定结果是稳定引用，且在调用时才读当前语言
   * 被缓存的是函数而非投影后的文案表，因此可以安全地随 inject 结果一起缓存，语言切换后调用它自然读到新语言
   * 本包命名空间的 `t` 走插槽座位（见 `WorkspaceGroupsProps`），官方这份不占座位
   */
  tWorkspace: WorkspaceTranslate
  /**
   * 官方 `sidebar` 命名空间的翻译函数
   *
   * 容器行的右键菜单要复用官方新建会话按钮的动词短语（`session.new.label`），那个键在 `sidebar` 命名空间里
   * 与 `tWorkspace` 同为稳定引用、调用时才读当前语言
   */
  tSidebar: SidebarTranslate
  /**
   * 官方会话操作与相对时间的解析器
   *
   * 是函数而不是值：官方文案由 `t` 在调用时投影
   * 渲染器会把注册项的 inject 结果缓存整个注册生命周期
   * 在 inject 里投影会冻结在首次渲染那一刻
   *
   * 官方 `ui-workspace` 必然在场：本包的区域靠它供的 `useWorkspaces` 等全局 hook 运转
   * 宿主装配里两者同生同灭，因此不另留「它不在场」的退路，缺它就是装配错误
   */
  official: () => OfficialSessionActions
  /**
   * 官方右键菜单注册表的解析器
   *
   * 与 `official` 同为延迟解析器，那个服务由 `ui-context-menu` 提供
   * 官方 `ui-workspace` 与本包都把它列进 `inject`，读到的必然是同一个服务
   *
   * 本包的会话菜单只借它的条目来源：官方与第三方插件注册进 `session` 的动作都会出现
   * 本包的条目接在它两端，面板仍由本包渲染，外观与行几何因此不受官方菜单那一套约束
   */
  menuRegistry: () => MenuRegistryFace
  /**
   * 行级子插槽的读取面
   *
   * 官方 `ui-workspace` 声明了四个行级子插槽，别的插件注册进它们
   * 本包接替父插槽后那些注册仍在 ledger 里，但本包不能再声明一遍（一个插槽只能有一个声明者）
   * 占用者因此从条目表里取出，由本包自己渲染
   *
   * 与 `official` 同一理由传解析器：占用者可能晚于本包加载
   */
  rowSlots: () => RowSlotFace
  /**
   * 官方 `contextMenu.icon` 那个 keyed 插槽里的字形
   *
   * 注册表条目只给图标键，字形由那个插槽的占用者渲染
   * 本包的面板自己渲染，因此要按 key 取一次，取不到时该条目只剩文字，不阻断菜单本身
   */
  menuIcon?: ((key: string) => ReactNode) | undefined
  /**
   * 「添加工作区」所需的官方服务面
   *
   * 与 `official` 同为延迟解析器
   * 解析结果为空表示本包没读到官方 directoryFlow 洞的占用者（宿主没装目录选择器，或官方注册不在场）
   * 此时入口按钮不渲染，不留点不动的死按钮
   *
   * 区域组件会给解析结果补一个 `onAdopted`，把「刚采纳了哪个工作区」这条事实接回来
   * @param onAdopted - 采纳成功后的回调，缺省时区域不处理新工作区的可见性
   */
  addWorkspace?:
    | ((onAdopted: AddWorkspaceActions['onAdopted']) => AddWorkspaceActions | undefined)
    | undefined
}

/**
 * 「添加工作区」直接转调的官方接口
 *
 * 采纳走官方工作区控制器的 `create`，选中后在建好的工作区里开新会话
 * 两处都是官方 WorkspaceBrowser 内部调的同一批接口，因此官方改行为时本包自动跟随，不另造 RPC
 */
export interface AddWorkspaceActions {
  /**
   * 把选中的宿主机目录登记为工作区
   *
   * 官方 `create` 回的是整个工作区视图，这里只取用得上的两格
   */
  createWorkspace: (path: string) => Promise<{ workspaceId: string; title: string }>
  /** 在指定工作区里开一个新会话并打开它 */
  startSession: (workspaceId: string) => void
  /** directoryFlow 洞占用者的解析器 */
  occupant: DirectoryFlowResolver
  /**
   * 新工作区采纳成功后的回调
   *
   * 采纳发生在「添加工作区」那个组件里，而「它会不会落在被聚焦的那一片里」要看整片列表的层级关系
   * 因此这条事实回传到区域组件，由它处理该工作区的可见性
   * @param workspaceId - 刚采纳的工作区
   * @param path - 它的 cwd
   * @param name - 它的显示名，聚焦确认框按它点名
   */
  onAdopted?: ((workspaceId: string, path: string, name: string) => void) | undefined
  /** 入口与错误框的文案 */
  labels: OfficialAddLabels
}

/**
 * 官方 `ui-workspace` 提供的会话操作
 *
 * 直接转调官方服务与控制器（`ctx.uiWorkspace` / `ctx.sessions`），不自行实现，官方改行为时本包自动跟随
 */
export interface OfficialSessionActions {
  /** 官方菜单「重命名」，宿主负责弹出输入与提交 */
  renameSession: (sessionId: string, title: string) => Promise<void>
  /** 官方菜单「分叉会话」，官方会打开分叉出的子会话 */
  forkSession: (sessionId: string) => void
  /** 官方菜单「归档会话」 */
  archiveSession: (sessionId: string) => Promise<void>
  /** 官方会话操作与重命名对话框的文案 */
  labels: OfficialSessionLabels
  /**
   * 格式化为官方风格的相对时间
   * @param updatedAt - 会话最近更新时间（epoch ms）
   * @param now - 当前时刻（epoch ms）
   */
  relativeTime: (updatedAt: number, now: number) => string
}
