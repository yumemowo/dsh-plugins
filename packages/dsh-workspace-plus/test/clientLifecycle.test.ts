import { describe, expect, it } from 'vitest'
import { COMPARE_MODE, apply } from '../src/client/index.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { RegionActions } from '../src/client/actions.ts'

/**
 * 对照模式下 `apply` 把左侧 `sidebar.workspaces` 交还官方 ui-workspace，改去注册
 * 右侧栏 tab，因此不往插槽里注册区域组件。下面依赖插槽注册的用例据此跳过
 * 而不是在两种模式下都硬跑——它们在对照模式下没有可断言的对象
 */
const REGION_REGISTRATIONS = COMPARE_MODE ? 0 : 1

/**
 * 插槽登记里属于区域本身的那一条
 *
 * 对照模式下 apply 不注册区域，但仍会为对照 tab 的体登记一次座位
 * 因此不能直接数 `register` 的调用次数，只数 `sidebar.workspaces` 那一条
 */
function regionRegistrations(registered: readonly unknown[]): unknown[] {
  return registered.filter(
    (entry) => (entry as { name?: string }).name === 'sidebar.workspaces',
  )
}

/**
 * 浏览器半边挂载期的生命周期
 *
 * 重点是 remote 命名空间的挂载与卸载必须成对：`$mount` 的 effect 挂在网关
 * 那一侧的 context 上，不是本包 fiber，因此本包必须自己保管并调用它的卸载
 * 函数。丢掉它的话，热重载（改插件代码后客户端会重新走一遍 apply）会在第二次
 * 挂载时撞上「方法已挂载」而整体失效——分组读不出、一切写操作都抛错
 */

/**
 * 造一个记录 effect 的客户端 context，并按需交出 `$mount` 的行为
 * @param options.mount - `$mount` 替身
 * @param options.services - 覆盖或补充服务表，分叉落位那几条用例要从这里塞官方服务与宿主方法
 */
function fakeContext(options: {
  mount?: () => Promise<() => Promise<void>>
  services?: Record<string, unknown>
} = {}) {
  const effects: (() => unknown)[] = []
  const disposers: (() => unknown)[] = []
  const warnings: unknown[][] = []
  const registered: unknown[] = []
  const opened: unknown[] = []
  const emitted: { event: string; args: unknown[] }[] = []
  const connectionListeners: (() => void)[] = []
  const services: Record<string, unknown> = {
    sessions: {
      list: { getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }) },
    },
    workspaces: {},
    locale: {
      register: () => () => {},
      bind: () => () => '',
      getSnapshot: () => ({ revision: 0 }),
      subscribe: () => () => {},
    },
    remote: {
      $mount: options.mount ?? (async () => async () => {}),
      // 订阅官方转发事件，返回反注册函数；本包只订阅 settings/document-updated
      $on: () => () => {},
    },
    'remote.workspacePlus': { list: async () => ({ ok: true, value: { byWorkspace: {} } }) },
    // 对照模式下 apply 经 ctx.inject 等 sidebarRightTabs，并从这里自动打开一次
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab: () => {} },
    slots: {
      // `slot.register` / `slot.inject` 都返回反注册函数，与真实渲染器一致
      inject: (_key: string, callback: () => unknown) => {
        const dispose = callback()
        return () => {
          if (typeof dispose === 'function') (dispose as () => void)()
        }
      },
      register: (entry: unknown) => {
        registered.push(entry)
        return () => {}
      },
      entriesOfSlot: () => [],
      subscribe: () => () => {},
    },
    ...options.services,
  }
  const ctx = {
    get: (name: string) => services[name],
    // apply 订阅 connection/reset 以在连接建立（含重连）后 reload ，缺了它 apply 直接 TypeError
    on: (event: string, listener: () => void) => {
      if (event === 'connection/reset') connectionListeners.push(listener)
      return () => {}
    },
    emit: (event: string, ...args: unknown[]) => {
      emitted.push({ event, args })
    },
    // 对照模式下 apply 会调 registerCompareTab，它经 ctx.inject 等 sidebarRightTabs
    // 这里给一个立即视为就绪的替身，缺了它会在注册前就 TypeError
    inject: (_deps: string[], callback: (injected: { get: (name: string) => unknown }) => unknown) => {
      const dispose = callback({ get: (name: string) => services[name] })
      return {
        dispose: async () => {
          void dispose
        },
      }
    },
    effect: (body: () => unknown) => {
      effects.push(body)
      const dispose = body()
      if (typeof dispose === 'function') disposers.push(dispose as () => unknown)
      return () => {}
    },
    logger: {
      warn: (...args: unknown[]) => {
        warnings.push(args)
      },
      info: () => {},
    },
    slots: services['slots'],
    remote: services['remote'],
  }
  return {
    ctx: ctx as unknown as Context,
    effects,
    disposers,
    warnings,
    registered,
    opened,
    emitted,
    /** 触发一次连接建立信号 */
    emitConnectionReset: () => {
      for (const listener of [...connectionListeners]) listener()
    },
    /** 跑一遍 apply 登记的全部 effect，并按逆序执行它们的收尾 */
    teardown: () => {
      for (const dispose of [...disposers].reverse()) dispose()
    },
  }
}

/** 让 apply 期间发起的那次挂载落地 */
async function settle(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('client half remote mount', () => {
  it('releases the previous mount so a reload can mount again', async () => {
    const unmounts: number[] = []
    let mounts = 0
    const mount = async (): Promise<() => Promise<void>> => {
      mounts += 1
      const id = mounts
      return async () => {
        unmounts.push(id)
      }
    }

    // 第一次加载：挂载一次
    const first = fakeContext({ mount })
    apply(first.ctx)
    await settle()
    expect(mounts).toBe(1)
    expect(regionRegistrations(first.registered)).toHaveLength(REGION_REGISTRATIONS)

    // 热重载：本包 fiber 卸载。`$mount` 的卸载函数必须被调用，否则第二次
    // 挂载会撞上「方法已挂载」——那正是分组功能整体失效的那条路径
    first.teardown()
    await settle()
    expect(unmounts).toEqual([1])

    // 重载后的第二次加载：有了上面的卸载，这次才挂得上
    const second = fakeContext({ mount })
    apply(second.ctx)
    await settle()
    expect(mounts).toBe(2)
    expect(regionRegistrations(second.registered)).toHaveLength(REGION_REGISTRATIONS)
  })

  it('releases a mount that only lands after the plugin was unloaded', async () => {
    const unmounts: string[] = []
    let resolveMount: ((dispose: () => Promise<void>) => void) | undefined
    const mount = (): Promise<() => Promise<void>> =>
      new Promise((resolve) => {
        resolveMount = resolve
      })

    const harness = fakeContext({ mount })
    apply(harness.ctx)

    // 卸载先于挂载落地：这时还没有卸载函数可调，因此落地那一刻必须当场退回
    harness.teardown()
    resolveMount?.(async () => {
      unmounts.push('late')
    })
    await settle()

    expect(unmounts).toEqual(['late'])
  })

  it('reports a failed mount instead of dropping an unhandled rejection', async () => {
    const failure = new Error('client api: method is already mounted')
    const harness = fakeContext({
      mount: async () => {
        throw failure
      },
    })

    apply(harness.ctx)
    await settle()

    // 挂载失败要留下可查的痕迹：界面只表现为分组不可用，不接住这次 rejection
    // 的话日志里什么都没有
    expect(harness.warnings.flat()).toContain(failure)
  })
})

describe.skipIf(COMPARE_MODE)('client half region registration', () => {
  it('registers as the renderer of sidebar.workspaces below the official priority', () => {
    const harness = fakeContext()
    apply(harness.ctx)

    // single 插槽：数值更低者渲染，官方用默认 0，因此必须用 -1 接替
    expect(harness.registered).toEqual([
      expect.objectContaining({ name: 'sidebar.workspaces', priority: -1 }),
    ])
  })
})

describe('client half data-plane retry', () => {
  /** 取回区域注入面，并让 remote 挂载落地 */
  async function injectedFace(
    mount?: () => Promise<() => Promise<void>>,
  ): Promise<{ harness: ReturnType<typeof fakeContext>; actions: RegionActions }> {
    const harness = fakeContext(mount === undefined ? {} : { mount })
    apply(harness.ctx)
    await settle()
    const entry = harness.registered[0] as { inject: () => RegionActions }
    return { harness, actions: entry.inject() }
  }

  it('keeps the ready subscription registered so a later signal can still retry', async () => {
    const { harness, actions } = await injectedFace()

    // 挂载已经完成：订阅落在「remote 已就绪」这条路径上
    let retries = 0
    const dispose = actions.onReady(() => {
      retries += 1
    })
    expect(retries).toBe(1)

    // 连接建立（含 dsh web 重启后的重连）必须还能再通知一次
    harness.emitConnectionReset()
    expect(retries).toBe(2)

    // 反注册之后不再通知
    dispose()
    harness.emitConnectionReset()
    expect(retries).toBe(2)
  })

  it('announces readiness when the mount lands after subscription', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const harness = fakeContext({
      // 挂载故意悬着，模拟「订阅早于 $mount 完成」
      mount: async () => {
        await gate
        return async () => {}
      },
    })
    apply(harness.ctx)

    const entry = harness.registered[0] as { inject: () => RegionActions }
    const actions = entry.inject()
    let retries = 0
    actions.onReady(() => {
      retries += 1
    })
    // 此时 remote 还没挂上，因此只有订阅、没有回调
    expect(retries).toBe(0)

    release?.()
    await settle()
    // 挂载落地时补发一次，早先失败的那次拉取因此有机会重来
    expect(retries).toBe(1)
  })
})

describe.skipIf(COMPARE_MODE)('client half session creation', () => {
  /** 取回区域注入面里那次 `startSession` 的实现 */
  async function startSessionWith(
    uiWorkspace: unknown,
  ): Promise<(workspaceId: string) => Promise<string | undefined>> {
    const harness = fakeContext()
    const services = harness.ctx as unknown as { get: (name: string) => unknown }
    const original = services.get
    ;(services as { get: (name: string) => unknown }).get = (name: string) =>
      name === 'uiWorkspace' ? uiWorkspace : original(name)

    apply(harness.ctx)
    await settle()

    // 注册项带着注入工厂，工厂产出的面里就是 startSession
    const entry = harness.registered[0] as {
      inject: () => { startSession: (id: string) => Promise<string | undefined> }
    }
    return entry.inject().startSession
  }

  it('opens the workspace through the official navigation service', async () => {
    const openedWorkspaces: unknown[] = []
    const uiWorkspace = {
      openWorkspace: async (workspaceId: unknown, beforeOpen?: (id: unknown) => void) => {
        openedWorkspaces.push(workspaceId)
        beforeOpen?.('session-1')
      },
    }

    const startSession = await startSessionWith(uiWorkspace)
    const sessionId = await startSession('w1')

    // 新建整段交给官方 `openWorkspace`：它复用该工作区已有的空白会话、没有才
    // 新建，并自带导航守卫。会话 id 只能从 `beforeOpen` 回调里取
    expect(openedWorkspaces).toEqual(['w1'])
    expect(sessionId).toBe('session-1')
  })

  it('leaves the id undefined when a newer navigation superseded this creation', async () => {
    const uiWorkspace = {
      // 本轮导航已被取代：官方不触发 `beforeOpen`，调用方因此不摆位置
      openWorkspace: async () => {},
    }

    const startSession = await startSessionWith(uiWorkspace)

    expect(await startSession('w1')).toBeUndefined()
  })

  it('selects a session through the official navigation service', async () => {
    const harness = fakeContext()
    const services = harness.ctx as unknown as { get: (name: string) => unknown }
    const original = services.get
    const opened: string[] = []
    ;(services as { get: (name: string) => unknown }).get = (name: string) =>
      name === 'uiWorkspace' ? { openSession: (id: string) => opened.push(id) } : original(name)

    apply(harness.ctx)
    await settle()

    const entry = harness.registered[0] as {
      inject: () => { openSession: (id: string) => void }
    }
    entry.inject().openSession('session-1')

    // 选中会话是导航事实，归官方 uiWorkspace 独占
    expect(opened).toEqual(['session-1'])
  })

})

describe.skipIf(COMPARE_MODE)('client half fork placement', () => {
  /** 一次分叉调用记下的现场 */
  interface ForkCall {
    /** 传进官方 `forkSession` 的来源会话 */
    source: string
    /** 官方回调是否已经交出了子会话 */
    observed: boolean
  }

  /**
   * 挂上分叉落位那几条用例要的服务
   *
   * 官方的 `forkSession` 在这里被接住：它照官方那样在创建之后调一次 `onCreated`，
   * 顺序因此与真实链路一致——落位写在子会话 id 交回来那一刻
   * @param moves - 记录每一次 `moveSession` 的入参
   * @param calls - 记录每一次分叉的现场
   * @param groups - 宿主侧的分组元数据，缺省是「源会话在 ws-1 的 group-a 里」
   */
  function forkHarness(options: {
    moves: unknown[][]
    calls: ForkCall[]
    groups?: Record<string, unknown[]>
    failMove?: Error
    /** 让落位前那次快照读取失败 */
    failLoad?: boolean
  }) {
    return fakeContext({
      services: {
        uiWorkspace: {
          forkSession: async (source: unknown, onCreated?: (child: unknown) => void) => {
            const call: ForkCall = { source: String(source), observed: false }
            options.calls.push(call)
            // 官方在 fork 之后、改标题之前调一次，落位就写在这一刻
            onCreated?.('s-child')
            call.observed = true
            return 's-child'
          },
        },
        'remote.workspacePlus': {
          list: async () => {
            if (options.failLoad === true) throw new Error('snapshot unavailable')
            return {
              ok: true,
              value: { byWorkspace: options.groups ?? { 'ws-1': [{ id: 'group-a', name: 'A', sessionIds: ['s-source'] }] } },
            }
          },
          moveSession: async (...args: unknown[]) => {
            if (options.failMove !== undefined) throw options.failMove
            options.moves.push(args)
            return { ok: true, value: { byWorkspace: {} } }
          },
        },
      },
    })
  }

  /**
   * 等分叉那条链走完
   *
   * 比 {@link settle} 多等几轮：落位目标在分叉之前要先读一次快照，那一步自己就是一次 remote 调用
   */
  async function settleFork(): Promise<void> {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
  }

  /** 取回分叉动作并让它落地 */
  async function forkWith(
    options: Parameters<typeof forkHarness>[0],
  ): Promise<{ fork: (id: string) => void; harness: ReturnType<typeof fakeContext> }> {
    const harness = forkHarness(options)
    apply(harness.ctx)
    await settle()
    const entry = harness.registered[0] as {
      inject: () => { official: () => { forkSession: (id: string) => void } }
    }
    return { fork: entry.inject().official().forkSession, harness }
  }

  it('places the forked child in the group that holds its source', async () => {
    const moves: unknown[][] = []
    const calls: ForkCall[] = []
    const { fork } = await forkWith({ moves, calls })

    fork('s-source')
    await settleFork()

    expect(calls.map((call) => call.source)).toEqual(['s-source'])
    // 子会话落进源会话那一组，源会话本身不动
    expect(moves).toEqual([['ws-1', 's-child', 'group-a']])
  })

  it('writes the placement before the fork call settles', async () => {
    // 分叉的创建与挂载之间隔着一次往返；晚写的话子会话会先在未分组区露一下再跳进分组
    // 这份现场在官方回调里就已经为真，因此判据要落在那一刻而不是整次调用之后
    const moves: unknown[][] = []
    const calls: ForkCall[] = []
    let movesAtObservation: number | undefined
    const harness = fakeContext({
      services: {
        uiWorkspace: {
          forkSession: async (_source: unknown, onCreated?: (child: unknown) => void) => {
            onCreated?.('s-child')
            movesAtObservation = moves.length
            return 's-child'
          },
        },
        'remote.workspacePlus': {
          list: async () => ({
            ok: true,
            value: { byWorkspace: { 'ws-1': [{ id: 'group-a', name: 'A', sessionIds: ['s-source'] }] } },
          }),
          moveSession: async (...args: unknown[]) => {
            moves.push(args)
            return { ok: true, value: { byWorkspace: {} } }
          },
        },
      },
    })
    apply(harness.ctx)
    await settle()
    const entry = harness.registered[0] as {
      inject: () => { official: () => { forkSession: (id: string) => void } }
    }

    entry.inject().official().forkSession('s-source')
    await settleFork()

    expect(calls).toEqual([])
    expect(movesAtObservation).toBe(1)
  })

  it('leaves the child ungrouped when the source sits in no group', async () => {
    const moves: unknown[][] = []
    const { fork } = await forkWith({ moves, calls: [], groups: {} })

    fork('s-source')
    await settleFork()

    // 源会话自己在未分组区里，子会话跟着它待在那儿，没有可写的归属
    expect(moves).toEqual([])
  })

  it('still forks when the placement snapshot cannot be read', async () => {
    // 分叉是用户的意图，归组只是附带的：落位前那次快照读不到时就当作「没有可落的分组」，照常发起分叉
    const moves: unknown[][] = []
    const calls: ForkCall[] = []
    const { fork } = await forkWith({ moves, calls, failLoad: true })

    fork('s-source')
    await settleFork()

    expect(calls.map((call) => call.source)).toEqual(['s-source'])
    expect(moves).toEqual([])
  })

  it('reports a failed placement without failing the fork', async () => {
    // 子会话已经建好了，归组只是锦上添花：写入失败不该冒泡成分叉失败
    const failure = new Error('move rejected')
    const { fork, harness } = await forkWith({ moves: [], calls: [], failMove: failure })

    fork('s-source')
    // 失败要穿过写入与它那层 catch，比成功路径多一次微任务
    await settleFork()
    await settle()

    expect(harness.warnings.flat()).toContain(failure)
  })
})

/**
 * 官方归档动作的适配
 *
 * 归档走官方 `uiWorkspace`，插件只把结果归一成三种界面结果，并按官方工作区菜单的做法
 * 在成功之后广播 `workspace/sessions-archived`，让下游插件（例如 worktree 清理）跟上
 */
describe('client half archive actions', () => {
  interface ArchiveHarness {
    ctx: Context
    archiveWorkspaceSessions: (workspaceId: string) => Promise<{ kind: string; count?: number }>
    archiveGroupSessions: (sessionIds: readonly string[]) => Promise<{ kind: string; count?: number }>
  }

  /** 挂上官方归档动作与记录调用的替身 */
  function harness(options: {
    calls: string[]
    archiveAll?: (id: string) => Promise<readonly string[]>
    archiveOne?: (id: string) => Promise<void>
  }): { harness: ReturnType<typeof fakeContext>; actions: ArchiveHarness } {
    const context = fakeContext({
      services: {
        uiWorkspace: {
          archiveAllSessions: async (workspaceId: unknown) => {
            options.calls.push(`all:${String(workspaceId)}`)
            return options.archiveAll === undefined ? ['s-1'] : options.archiveAll(String(workspaceId))
          },
          archiveSession: async (sessionId: unknown) => {
            options.calls.push(`one:${String(sessionId)}`)
            if (options.archiveOne !== undefined) await options.archiveOne(String(sessionId))
          },
        },
      },
    })
    apply(context.ctx)
    const entry = context.registered[0] as {
      inject: () => Pick<RegionActions, 'archiveWorkspaceSessions' | 'archiveGroupSessions'>
    }
    return { harness: context, actions: entry.inject() as unknown as ArchiveHarness }
  }

  it('archives a workspace through the official navigation service and announces the ids', async () => {
    const calls: string[] = []
    const { harness: context, actions } = harness({ calls })

    const outcome = await actions.archiveWorkspaceSessions('ws-1')

    expect(calls).toEqual(['all:ws-1'])
    expect(outcome).toEqual({ kind: 'archived', count: 1 })
    expect(context.emitted).toEqual([{ event: 'workspace/sessions-archived', args: [['s-1']] }])
  })

  it('reports active sessions when the host refuses the workspace archive', async () => {
    const calls: string[] = []
    const { harness: context, actions } = harness({
      calls,
      archiveAll: async () => {
        const error = new Error('active') as Error & { rpcError: unknown }
        error.name = 'WorkspaceArchiveError'
        error.rpcError = { code: 'workspace/sessions-active', details: { sessions: ['s-1', 's-2'] } }
        throw error
      },
    })

    const outcome = await actions.archiveWorkspaceSessions('ws-1')

    expect(outcome).toEqual({ kind: 'active', count: 2 })
    expect(context.emitted).toEqual([])
  })

  it('archives group sessions one by one and stops at the first refusal', async () => {
    const calls: string[] = []
    const { harness: context, actions } = harness({
      calls,
      archiveOne: async (id) => {
        if (id !== 's-2') return
        const error = new Error('active') as Error & { rpcError: unknown }
        error.name = 'WorkspaceArchiveError'
        error.rpcError = { code: 'workspace/session-active', details: { activity: [] } }
        throw error
      },
    })

    const outcome = await actions.archiveGroupSessions(['s-1', 's-2', 's-3'])

    expect(calls).toEqual(['one:s-1', 'one:s-2'])
    expect(outcome).toEqual({ kind: 'active', count: 1 })
    // 已经归档的那条仍要广播，后面的下游清理不必等整组完成
    expect(context.emitted).toEqual([{ event: 'workspace/sessions-archived', args: [['s-1']] }])
  })

  it('reports a generic failure for unexpected archive errors', async () => {
    const calls: string[] = []
    const { actions } = harness({
      calls,
      archiveOne: async () => { throw new Error('boom') },
    })

    expect(await actions.archiveGroupSessions(['s-1'])).toEqual({ kind: 'failed' })
  })
})
