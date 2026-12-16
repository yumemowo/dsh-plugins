/**
 * 工作区分组插件的浏览器半边
 *
 * 注册进侧边栏 shell 的 `sidebar.workspaces` 区域。该插槽是 `single` 类型
 * 同一优先级重复注册会抛错，且数值更低的优先级渲染。官方 ui-workspace 用默认优先级 0，本包以 `priority: -1` 成为渲染者
 *
 * 本包自己不声明任何子插槽：`sidebar.workspaces.directoryFlow` 已被 ui-workspace 声明
 * 而一个插槽只能有一个声明者，重复声明会直接抛错
 * 「添加工作区」因此复用官方那个洞，接替父插槽只是不再渲染官方组件，官方那条注册仍留在 ledger 里
 * 洞的声明与占用者（native / browse 目录选择器）都还在，本包直接取它的占用者渲染
 *
 * 文案走两条官方路径：本包自己的 `workspacePlus` 命名空间由 `locale.register` 注册
 * 组件从插槽注入的 `t` 座位取用（渲染期绑定，语言切换后自动重新渲染）
 * 会话行的固定名（空白行显示官方「新会话」）、那三项官方操作的文案、以及相对时间都直接绑官方 `workspace` 命名空间，官方改文案时本包逐键跟随
 *
 * 新建会话不自行拼流程，而是走官方导航服务 `ctx.uiWorkspace`
 * 它复用目标工作区已有的空白会话，与官方 WorkspaceBrowser 的「新建」是同一条路径
 */
import type { Context } from '@deepseek-ai/cordis'
import type { IWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ISessions, SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
// 仅用于引入 ui-renderer 的客户端类型增强（ctx.slots 等）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 仅用于引入官方转发事件的键域声明（`ctx.remote.$on` 认得哪些事件名）
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// 仅用于引入 sidebar 的插槽声明增强（sidebar.workspaces 的 SlotMap 条目）
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// 仅用于引入官方 workspace 语言包的键域声明（LocaleNamespaceMap）与 ctx.uiWorkspace 的服务类型
// 本包复用官方文案与官方动作，靠这份声明让官方改键名时在 tsc 阶段就暴露，而不是运行期显示原始键名
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { REMOTE_CONTRIBUTION, SERVICE, callRemote, normalizeSnapshot } from './remote.ts'
import type { WorkspaceGroupsSnapshot } from './remote.ts'
import { forkPlacement } from './data/forkPlacement.ts'
import { registerCompareTab } from './compare.tsx'
import { NS, en, zh } from './locales.ts'
import { officialAddLabels, officialSessionLabels, timeLabel } from './official.ts'
import type { ArchiveOutcome, RegionActions, AddWorkspaceActions, OfficialSessionActions } from './actions.ts'
import { directoryFlowOccupant, directoryFlowSource } from './directoryFlow.ts'
import { menuRegistryActions } from './menuRegistrySource.ts'
import { menuIconOf } from './menuIcon.ts'
import { renderRowSlot } from './rowSlots.ts'
import type { RowSlotFace, RowSlotOwner, StandardHooks } from './rowSlots.ts'
import { hostInfoSource } from './hostInfo.ts'
import { createNotice } from './notice.ts'
import { createCopyId } from './copyId.ts'
import { WorkspaceGroupsRegion } from './views/WorkspaceGroupsRegion.tsx'
import { createViewModeStore, sharedViewModeStore } from './store/viewMode.ts'

/**
 * 浏览器半边声明的服务依赖
 *
 * `uiWorkspace` 与 `contextMenus` 在这里声明而不是运行期去试
 * 官方 `ui-workspace` 也把它们列进自己的 `inject`，本包接替它渲染的那一片区域
 * 两者缺一个，区域就没有可转调的导航或菜单来源
 * 声明之后 cordis 保证 `apply` 跑起来时它们都在场
 * 后面各处读它们不必再留「可能没有」的分支
 */
export const inject = [
  'slots',
  'sessions',
  'workspaces',
  'uiWorkspace',
  'contextMenus',
  'locale',
  'remote',
  'uiSession.sessionStatus',
]

/**
 * 设置页里本包那一条的命名空间
 *
 * 就是宿主那一行 Loader 条目的 id，与 `cordis.patch.yml` 的 `id: workspace-plus` 同值
 * 客户端不得引用宿主那半边的模块，因此这一格在这里另写一份、不导入 `../index.ts`
 */
const SETTINGS_NS = 'workspace-plus'

/**
 * 对照模式开关
 *
 * `true` 时左侧 `sidebar.workspaces` 交还官方 ui-workspace
 * 本区域改挂进 DSH 原生右侧栏的一个 tab（`dsh-client-ui-sidebar-right`），便于和官方渲染同屏比对
 * `false` 时维持 `priority: -1` 接替左侧区域
 *
 * 之所以是编译期常量而不是配置项：这是开发期的对照开关，不是要交付给用户的能力，配置化反而要多一套 schema 与文档
 */
export const COMPARE_MODE = false
// export const COMPARE_MODE = true

/**
 * 插件入口
 */
export function apply(ctx: Context): void {
  // 这几个服务都在 `inject` 里声明，cordis 因此在它们齐备时才跑 apply，这里取到的必然在场
  const sessions = ctx.get('sessions') as unknown as ISessions
  const workspaces = ctx.get('workspaces') as unknown as IWorkspaces
  const locale = ctx.get('locale') as LocaleRuntime

  // 两种注册形式：带类型合并的整表形式按内置语言 id 传字典
  ctx.effect(
    () => locale.register(NS, { zh, en }),
    'workspace-plus: dictionaries',
  )

  /**
   * 数据面可 reload 的时刻
   *
   * 两个来源合成一条信号，两者都会让此前的拉取以失败告终，而失败之后没有别的东西会重试
   * - 本包 remote 命名空间挂载完成，首次拉取常常早于它
   * - 官方 `connection/reset`，连接建立（含服务重启后的重连）才允许发起调用
   *
   * 只挂「挂载完成」不够，连接未就绪时那次 reload 同样失败，界面因此会停在空快照上
   */
  const readyListeners = new Set<() => void>()
  /** 广播一次可 reload 信号，订阅者各自重新拉取 */
  const announceReady = (): void => {
    for (const listener of [...readyListeners]) listener()
  }
  const onReady = (listener: () => void): (() => void) => {
    readyListeners.add(listener)
    // 挂订阅之后再补发一次：订阅者可能错过此前的连接建立，而 remote 已经可用
    if (groupsApi !== undefined) listener()
    return () => {
      readyListeners.delete(listener)
    }
  }

  // 连接建立（含重连）时必须 reload ：此前失败的拉取没有别的重试机会
  // 订阅在组件的 effect 之前注册，因此首帧那次失败必定能等到这里的补发
  ctx.effect(
    () =>
      ctx.on('connection/reset', () => {
        announceReady()
      }),
    'workspace-plus: connection reset',
  )

  /**
   * 本包的行配置改动之后要 reload 一次快照
   *
   * 两个可调项是 volatile 字段：改动走 Loader 的短路径，宿主不会重跑 apply，也就不会主动推新值过来
   * 浏览器这一侧因此只有 `connection/reset` 才会 reload ，改了设置页里的数字就要重连或刷新才看得见
   * 订阅官方的 `settings/document-updated`，命中本包时 reload ，与 `ui-settings` 自己的重读同一做法
   *
   * 事件名取自官方转发白名单（`dsh-api-remotes` 的 `API_REMOTE_FORWARDED_EVENTS`），账本由宿主那一侧维护
   */
  ctx.effect(
    () =>
      ctx.remote.$on('settings/document-updated', (ns) => {
        if (ns !== SETTINGS_NS) return
        announceReady()
      }),
    'workspace-plus: settings refresh',
  )

  /** 挂载本包自己的 remote 命名空间，成功后取回可调用的方法表 */
  let groupsApi: Record<string, (...args: never[]) => Promise<never>> | undefined
  ctx.effect(
    () => {
      let disposed = false
      /** `$mount` 的卸载函数，挂载完成前一直是 undefined */
      let unmount: (() => Promise<void>) | undefined
      /** 分叉落位那条流的退订函数，挂载完成前一直是 undefined */
      let stopChanges: (() => void) | undefined
      void ctx.remote
        .$mount(REMOTE_CONTRIBUTION as never)
        .then((dispose) => {
          // 卸载早于挂载落地时必须当场退回这次挂载
          // `$mount` 的 effect 挂在网关自己那一侧的 context 上（不是本包 fiber），丢掉卸载函数等于让它永久留着
          // 热重载后的第二次挂载会撞上「已挂载」而整体失效
          if (disposed) {
            void dispose()
            return
          }
          unmount = dispose
          // 服务键按 descriptor 的 namespace 注册（remote.<namespace>），不是包名
          // typert 网关以 namespace 归组安装方法表
          groupsApi = ctx.get(`remote.${SERVICE}`) as typeof groupsApi
          // 命名空间挂上之后才能订这条流：方法表不在时它没有可调的入口
          stopChanges = followSnapshotChanges()
          // 订阅者保持在册：连接重置时还要再通知一次，清掉就等于丢掉了重试入口
          announceReady()
        })
        .catch((reason: unknown) => {
          // 挂载失败必须留下可查的痕迹：它让分组整体不可用，不接住这次 rejection 的话日志里什么都没有
          ctx.logger.warn('workspace-plus: remote mount failed')
          ctx.logger.warn(reason)
        })
      return () => {
        disposed = true
        groupsApi = undefined
        stopChanges?.()
        stopChanges = undefined
        // 卸载是异步的，调用方不必等它，但必须发起
        void unmount?.()
      }
    },
    'workspace-plus: remote mount',
  )

  // 官方 `workspace` 命名空间的翻译函数：绑定结果是稳定引用，且在调用时才读当前语言
  // 被缓存的是函数而不是投影后的文案表，因此可放心随 inject 结果或渲染期解析一起缓存，语言切换后调用它自然读到新语言
  const tWorkspace = locale.bind('workspace')
  // 容器行右键菜单里的「新建会话」取官方 sidebar 新建按钮的动词短语，那个键在 `sidebar` 命名空间，绑定语义同上
  const tSidebar = locale.bind('sidebar')

  /**
   * 操作结果（复制、归档）的通知源
   *
   * 全区域共用它，因此同一时刻至多只有一条提示
   */
  const notice = createNotice()
  /**
   * 复制标识的动作
   *
   * 失败文案在这里现取：绑定的翻译函数在调用时才读当前语言，切换语言后失败提示跟着变
   */
  const copyId = createCopyId(notice, () => tWorkspace('toast.sessionIdCopyFailed'))

  const requireApi = (): Record<string, (...args: never[]) => Promise<never>> => {
    if (groupsApi === undefined) throw new Error('workspace-plus remote is not ready')
    return groupsApi
  }

  /**
   * 上一次解析出的官方动作对象及其依据的服务
   *
   * 官方 `ui-workspace` 是单例，同一个服务期间复用同一个对象即可
   */
  let cachedOfficial: { service: UiWorkspace; value: OfficialSessionActions } | undefined

  /**
   * 调一个宿主方法并取回完整形状的快照
   *
   * 每个方法都回整份快照，因此收口在这里统一补齐缺格，浏览器半边热重载会换到新客户端，而宿主半边要重启 `dsh` 才换
   * 中间那段窗口里收到的是旧形状（没有 `workspaceGroups`），缺格不补会在遍历时抛错、把整片区域打挂
   * @param method - 宿主 remote 面上的方法名
   * @param args - 该方法的参数，按宿主声明的顺序
   * @returns 两个字段都在的快照
   */
  const callSnapshot = async (
    method: string,
    args: unknown[] = [],
  ): Promise<WorkspaceGroupsSnapshot> => {
    return normalizeSnapshot(await callRemote<unknown>(requireApi(), method, args))
  }

  const loadGroups = (): Promise<WorkspaceGroupsSnapshot> => callSnapshot('list')

  /**
   * 把归档拒绝归一成界面结果
   *
   * 官方客户端插件不共享错误类身份，因此按名称与 `rpcError.code` 判断
   */
  const archiveFailure = (reason: unknown): ArchiveOutcome => {
    if (reason instanceof Error && reason.name === 'WorkspaceArchiveError') {
      const rpcError = (reason as {
        rpcError?: { code?: string; details?: { sessions?: readonly unknown[] } }
      }).rpcError
      if (rpcError?.code === 'workspace/sessions-active') {
        return { kind: 'active', count: rpcError.details?.sessions?.length ?? 1 }
      }
      if (rpcError?.code === 'workspace/session-active') {
        return { kind: 'active', count: 1 }
      }
    }
    return { kind: 'failed' }
  }

  /**
   * 订阅分组快照的写入通知
   *
   * 写在宿主侧，界面本地的状态只能靠它知道「该 reload 一次」
   * 宿主那侧的信号取自存储域写盘确认之后的 `domain/changed`，因此收到帧时快照已经是新的
   *
   * 帧里带着写入涉及的表与键，但今天只当刷新触发器用，位置与时序都以下一次快照为准
   * 断线与重连交给网关的 `$stream`，这里不自己重试
   */
  const followSnapshotChanges = (): (() => void) => {
    const api = groupsApi as
      | { followSnapshotChanges?: (signal: AbortSignal) => AsyncIterable<unknown> }
      | undefined
    const open = api?.followSnapshotChanges
    if (open === undefined) return () => {}
    // 被动连接的客户端没有 $stream（交互等级不足），此时不订阅，界面靠 connection/reset  reload 
    const openStream = (ctx.remote as { $stream?: unknown }).$stream
    if (typeof openStream !== 'function') return () => {}
    const stream = ctx.remote.$stream<unknown>({
      name: 'workspace-plus snapshot changes',
      open: (signal) => open(signal),
      ended: () => new Error('workspace-plus snapshot change stream ended'),
    })
    void (async () => {
      try {
        for await (const frame of stream) {
          // 帧只说明「某一笔写入落盘了」，内容仍以下一次快照为准
          void frame
          announceReady()
        }
      } catch (reason: unknown) {
        // 流断掉不是致命错误：网关会重开，而 reload 本身另有 connection/reset 兜底
        ctx.logger.warn('workspace-plus: snapshot change stream failed')
        ctx.logger.warn(reason)
      }
    })()
    return () => {
      void stream.dispose()
    }
  }

  /**
   * 分叉一条会话，并把分叉出的会话落进源会话所在的分组
   *
   * 分叉本身走官方 `uiWorkspace.forkSession`，另接一个 `onCreated` 取回子会话 id
   * 官方自己的入口也传了这个回调（给埋点用），但插件接不到别人发起的调用——只有本包自己发起时才拿得到子会话 id
   *
   * 落位目标在分叉之前算好，回调一到就写：分叉的创建与挂载之间隔着一次往返
   * 晚写的话子会话会先在未分组区露一下再跳进分组
   *
   * 读快照失败不能让分叉也跟着失败：分叉是用户的意图，归组只是附带的
   * 因此那一格失败时按「没有可落的分组」处理，照常发起分叉
   * @param sourceId - 分叉的来源会话
   */
  const forkSessionIntoSourceGroup = async (sourceId: string): Promise<void> => {
    const uiWorkspace = ctx.get('uiWorkspace') as UiWorkspace
    const placement = await loadGroups()
      .then((groups) => forkPlacement({ sourceId, byWorkspace: groups.byWorkspace }))
      .catch(() => undefined)
    let moved: Promise<unknown> | undefined
    await uiWorkspace.forkSession(sourceId as never, (created) => {
      if (placement === undefined) return
      moved = callSnapshot('moveSession', [placement.workspaceId, String(created), placement.groupId])
    })
    // 子会话已经建好了，归组失败不该冒泡成分叉失败
    await moved?.catch((reason: unknown) => {
      ctx.logger.warn('workspace-plus: fork placement failed')
      ctx.logger.warn(reason)
    })
  }

  /**
   * 官方会话操作的复用面
   *
   * 动作直接调官方服务（`ctx.uiWorkspace` 的分叉/归档、`ctx.sessions` 绑定的重命名）
   * 这三处正是官方会话菜单内部调用的同一批接口，因此官方改行为时本包自动跟随
   * 文案与相对时间在这里按调用时的语言投影，本函数由区域组件在每次渲染时调用（见 `RegionActions.official`）
   * 因此语言切换后重新投影，不会冻结在注册那一刻
   *
   * `uiWorkspace` 在 `inject` 里声明，因此这里必然是同一个服务，不必再判有没有
   * @returns 官方动作，同一个服务期间复用同一个对象
   */
  const officialActions = (): OfficialSessionActions => {
    const uiWorkspace = ctx.get('uiWorkspace') as UiWorkspace

    // 服务没换人时复用同一个对象：这一格会传进行级 memo 的比对，每次渲染新建一个会让每一行都判定为变过
    if (cachedOfficial !== undefined && cachedOfficial.service === uiWorkspace) {
      return cachedOfficial.value
    }

    const value: OfficialSessionActions = {
      // 重命名没有走 uiWorkspace，官方把这条留在会话对象上，菜单里也是同一个入口
      // 走 binding 而不是另造 RPC，接受规范化与错误语义
      renameSession: async (sessionId, title) => {
        const face = sessions.binding(sessionId as never)?.session
        if (face === undefined) throw new Error(`unknown session "${sessionId}"`)
        const result = await face.rename(title)
        if (!result.ok) throw new Error(result.error.message)
      },
      // 官方菜单把 fork 的失败咽掉（分叉失败不该弹错），这里保持同一行为
      // 开关打开时执行权收在本包：官方的分叉入口不给回调，而落位正需要子会话 id（见 `data/forkPlacement.ts`）
      // 开关关着时这一支不会被调到，菜单里那一项仍在注册表手里
      forkSession: (sessionId) => {
        void forkSessionIntoSourceGroup(sessionId).catch(() => {})
      },
      archiveSession: (sessionId) => uiWorkspace.archiveSession(sessionId as never),
      // 文案在取用时才投影，不是在造这个对象时，绑定结果在调用时才读当前语言，写成取值器就能既复用对象、又让切换语言后的下一次读取拿到新译文
      get labels() {
        return officialSessionLabels(tWorkspace)
      },
      relativeTime: (updatedAt, now) => timeLabel(updatedAt, now, tWorkspace),
    }
    cachedOfficial = { service: uiWorkspace, value }
    return value
  }

  /** 官方右键菜单注册表的解析器，宿主没装它时返回 undefined（见 RegionActions.menuRegistry） */
  const menuRegistry = menuRegistryActions(ctx)
  /** 注册表条目的图标键 -> 字形，字形由官方那个 keyed 插槽的占用者渲染 */
  const menuIcon = menuIconOf(ctx.slots)

  /**
   * 四个行级子插槽的读取面
   *
   * 占用者是别的插件注册的，加载顺序不受本包约束，因此渲染期才去条目表里读
   * 占用者声明了命名空间才需要语言服务那一格，绑定结果在调用时才读当前语言
   */
  const rowSlotFace = (): RowSlotFace => ({
    render: (key: string, owner: RowSlotOwner, standard?: StandardHooks, omit?: readonly string[]) =>
      renderRowSlot(ctx.slots, locale, key, { ...owner }, standard, omit),
  })

  /**
   * 「添加工作区」的复用面
   *
   * 采纳调官方工作区控制器的 `create`，选中后调官方 `uiWorkspace.startSession` 在新工作区里开会话
   * 两处正是官方 WorkspaceBrowser 内部调的同一批接口
   * picking 交互整段借用官方 `sidebar.workspaces.directoryFlow` 洞的占用者，本包接替父插槽并未清除官方那条注册
   * 洞的声明与占用者因此都还在（见 `directoryFlow.ts`）
   *
   * 与 `officialActions` 同为延迟到渲染期的解析器。解析结果为空表示本包没读到占用者（宿主没装目录选择器插件）
   * 此时入口按钮整体不渲染，不留点不动的死按钮
   * @param onAdopted - 采纳成功后的回调，区域组件用它展开新工作区并判断该不该嵌进某个分组
   * @returns 添加工作区的动作，控制器或洞占用者缺失时为 undefined
   */
  const addWorkspaceActions = (
    onAdopted: AddWorkspaceActions['onAdopted'],
  ): AddWorkspaceActions | undefined => {
    if (directoryFlowOccupant(ctx.slots) === undefined) return undefined
    return {
      createWorkspace: (path) => workspaces.create({ path }),
      // 官方在采纳成功后立刻在新工作区开会话，与官方 WorkspacePickFlow 里那条一致
      startSession: (workspaceId) => void (ctx.get('uiWorkspace') as UiWorkspace).startSession(workspaceId as never),
      // 传解析器而不是当次读数，占用者可能在两次渲染之间换人
      occupant: () => directoryFlowOccupant(ctx.slots),
      // 区域组件把「刚采纳了哪个工作区」接回去，据此判断它在新会话打开那一刻可不可见
      onAdopted,
      labels: officialAddLabels(tWorkspace),
    }
  }

  /**
   * 注入面
   *
   * 除动作外还带一个 `hooks` 隔间：渲染器会把里面的每个源绑成 `use<Source>` 选择器 hook 交给组件，映射是：
   * `directoryFlow` → `useDirectoryFlow`，`hostInfo` → `useHostInfo`
   * 官方 `WorkspaceBrowserInjected` 用的就是这套机制
   * 洞的占用情况因此是可订阅的，目录选择器插件晚于本包加载时入口按钮照样会出现
   * 宿主的 home 也同理可订阅（首个 ready 帧到达前是空的）
   */
  type InjectedFace = RegionActions & {
    hooks: {
      directoryFlow: ReturnType<typeof directoryFlowSource>
      hostInfo: ReturnType<typeof hostInfoSource>
    }
  }

  const injected = (): InjectedFace => {
    const uiWorkspace = ctx.get('uiWorkspace') as UiWorkspace
    const hooks = {
      directoryFlow: directoryFlowSource(ctx.slots),
      hostInfo: hostInfoSource(ctx),
    }
    return {
      archiveWorkspaceSessions: async (workspaceId: string): Promise<ArchiveOutcome> => {
        try {
          const archived = await uiWorkspace.archiveAllSessions(workspaceId as never)
          if (archived.length > 0) ctx.emit('workspace/sessions-archived', archived)
          return { kind: 'archived', count: archived.length }
        } catch (reason: unknown) {
          return archiveFailure(reason)
        }
      },
      archiveGroupSessions: async (sessionIds: readonly string[]): Promise<ArchiveOutcome> => {
        const archived: string[] = []
        for (const sessionId of sessionIds) {
          try {
            await uiWorkspace.archiveSession(sessionId as never)
            archived.push(sessionId)
          } catch (reason: unknown) {
            if (archived.length > 0) ctx.emit('workspace/sessions-archived', archived as never)
            return archiveFailure(reason)
          }
        }
        if (archived.length > 0) ctx.emit('workspace/sessions-archived', archived as never)
        return { kind: 'archived', count: archived.length }
      },
      openSession: (sessionId: string) => {
        // 选中会话是导航事实，归官方 `uiWorkspace` 独占，本包不自行改选中态
        // 直接转调它，官方改导航行为时本包自动跟随
        uiWorkspace.openSession(sessionId as never)
      },
      startSession: async (workspaceId: string) => {
        // 新建会话整段走官方导航服务：`openWorkspace` 复用该工作区已有的空白会话，没有才新建
        // 官方 WorkspaceBrowser 的「新建」也是这条路径，因此连点两次不会攒出两条空会话
        // 它内部还用 `ctx.layout` 起了导航守卫，点完立刻切走时这次新建会被取代，与官方行为一致
        //
        // 它返回 void，会话 id 因此从 `beforeOpen` 回调里取，官方只在这轮导航仍有效时才回调
        // 被取代时回调不触发，id 停在 undefined
        let target: string | undefined
        await uiWorkspace.openWorkspace(workspaceId as never, (sessionId) => {
          target = String(sessionId)
        })
        return target
      },
      onReady,
      loadGroups,
      createGroup: (workspaceId, name) => callSnapshot('createGroup', [workspaceId, name]),
      renameGroup: (workspaceId, groupId, name) =>
        callSnapshot('renameGroup', [workspaceId, groupId, name]),
      deleteGroup: (workspaceId, groupId) => callSnapshot('deleteGroup', [workspaceId, groupId]),
      // 选择器用空串表示「不属于任何分组」，宿主接口用 null 表达同一含义
      moveSession: (workspaceId, sessionId, groupId) =>
        callSnapshot('moveSession', [
          workspaceId,
          sessionId,
          groupId === '' ? null : groupId,
        ]),
      setSegmentOrder: (key, order) => callSnapshot('setSegmentOrder', [key, order]),
      // 锚点传的是实参本身而不是空串的转换：缺席表示「挪到末尾」，与空串是同形但不同义的两种读法
      moveGroupBefore: (workspaceId, groupId, beforeGroupId) =>
        callSnapshot('moveGroupBefore', [workspaceId, groupId, beforeGroupId]),
      createVirtualWorkspace: (name) => callSnapshot('createVirtualWorkspace', [name]),
      moveVirtualWorkspaceBefore: (groupId, beforeGroupId) =>
        callSnapshot('moveVirtualWorkspaceBefore', [groupId, beforeGroupId]),
      renameVirtualWorkspace: (groupId, name) =>
        callSnapshot('renameVirtualWorkspace', [groupId, name]),
      deleteVirtualWorkspace: (groupId) => callSnapshot('deleteVirtualWorkspace', [groupId]),
      moveWorkspace: (workspaceId, groupId) =>
        callSnapshot('moveWorkspace', [workspaceId, groupId === '' ? null : groupId]),
      nestWorkspaces: (workspaceIds, parentWorkspaceId, groupId) =>
        callSnapshot('nestWorkspaces', [workspaceIds, parentWorkspaceId, groupId]),
      unnestWorkspaces: (workspaceIds) => callSnapshot('unnestWorkspaces', [workspaceIds]),
      setNested: (enabled) => callSnapshot('setNested', [enabled]),
      forgetWorkspace: (workspaceId) => callSnapshot('forgetWorkspace', [workspaceId]),
      focusEntry: (address) => callSnapshot('focusEntry', [address]),
      togglePinned: (address) => callSnapshot('togglePinned', [address]),
      // 置顶集合归官方注册表，直接调官方工作区控制器，不另造 RPC
      // 不接返回值：置顶集合由官方快照下发，这里已经读同一份
      setSessionPinned: async (sessionId: string, pinned: boolean) => {
        if (pinned) await workspaces.pinSession(sessionId as never)
        else await workspaces.unpinSession(sessionId as never)
      },
      // 工作区换位直接走官方工作区控制器的 `insertBefore`，不另造 RPC
      // 它自带乐观更新与对账（`lib/client.js` 的 `installOrder`），结果经官方快照推送回来，本包不接返回值
      insertWorkspaceBefore: async (workspaceId: string, beforeWorkspaceId: string | undefined) => {
        await workspaces.insertBefore(workspaceId as never, beforeWorkspaceId as never)
      },
      // 工作区自身的改名与删除直接走官方工作区控制器，不另造 RPC，删除只移除注册，文件夹与会话记录都由宿主保留
      renameWorkspace: (workspaceId, title) =>
        workspaces.rename(workspaceId as never, title).then(() => undefined),
      deleteWorkspace: (workspaceId) => workspaces.delete(workspaceId as never),
      // 复制只是一次剪贴板写入：它不读写任何界面状态，通知由订阅这份源的那一处渲染
      notice,
      copyId,
      // 结果条数上限直接读官方控制器上的那一格，不自己定一个数，它就是线上响应契约里的上限，官方改它时本包自动跟随
      searchResultLimit: sessions.searchResultLimit,
      tWorkspace,
      tSidebar,
      // 传解析器而不是值：文案按调用当刻的语言投影（见 RegionActions.official）
      official: officialActions,
      // 同为解析器：与 official 一起在区域渲染期取一次
      menuRegistry,
      menuIcon,
      rowSlots: rowSlotFace,
      // 同为解析器：它还要去读官方 directoryFlow 洞的占用者
      addWorkspace: addWorkspaceActions,
      hooks,
    }
  }

  // 样式由各组件的 .module.css 在 import 时注入（构建期已折进产物）
  // 卸载由模块系统的样式记账处理，无需显式移除

  // 展示方式的存储只建一份，两条注册路径共用它
  // 对照模式下本区域挂在会话作用域的右侧栏 tab 里，若各建一份实例，展示方式就会按会话分开存
  // `sharedViewModeStore` 让 `create` 恒交回这一个实例，于是两种形态读到的是同一份设置、同一个持久化键
  const viewModeStore = sharedViewModeStore(createViewModeStore())

  // 对照模式：把左侧 `sidebar.workspaces` 交还官方 ui-workspace
  // 本区域改挂进 DSH 原生右侧栏的一个 tab，好和官方渲染同屏比对
  if (COMPARE_MODE) {
    ctx.effect(
      () => registerCompareTab(ctx, injected(), locale, viewModeStore),
      'workspace-plus: compare tab',
    )
    return
  }

  // 接替模式：priority: -1 —— 覆盖官方 ui-workspace（其优先级为默认 0）
  // `locale: NS` 让 shell 在渲染期注入本包命名空间的 `t` 座位
  // 官方 `workspace` 语言包不另占座位，由 officialActions 自行 bind（见那里）
  // `store` 座位让渲染器把 `useStore` 与已绑定的 `actions` 一并交给区域组件
  ctx.slots.inject('sidebar.workspaces', () =>
    ctx.slots.register(
      {
        name: 'sidebar.workspaces',
        priority: -1,
        store: viewModeStore,
        inject: injected,
        locale: NS,
      },
      WorkspaceGroupsRegion as never,
    ),
  )
}

export type { SessionListState }
