// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceGroupsRegion } from '../src/client/views/WorkspaceGroupsRegion.tsx'
import type { WorkspaceGroupsProps } from '../src/client/views/WorkspaceGroupsRegion.tsx'
import { zone, row, fire, flush, mountRegion, regionProps, sharedTransfer, summary, transferable, withTransfer } from './support/dndDom.ts'
import { snapshot } from './snapshot-stub.ts'
import { storeViewModeProps, viewModeStoreStub } from './viewMode-stub.ts'

/**
 * 会话归组拖拽的真实 DOM
 *
 * 落点算错、标记画错、提交两次，界面上都不会报错，只表现为「拖过去放不进那个分组」「松手后放进了两处」
 * 因此逐条断言的是交给宿主的 `moveSession` 调用与落点标记画在哪个元素上
 *
 * jsdom 不实现 `DataTransfer`（用例里用最小替身），也不做布局（`getBoundingClientRect()` 恒为全零）
 * `elementFromPoint` 与 `setPointerCapture` 同样缺席，因此命中走事件目标向上找标记元素
 * 用例只需把事件派发到目标元素上，不必给定确切坐标
 *
 * 造事件、造矩形带、挂载区域这些每个 DOM 测试都要的东西在 `./support/dndDom.ts`
 */

/** 未归组那一段的会话 */
const LOOSE_IDS = ['session-1', 'session-2']

/** 分组「group-a」里的会话，两条以便验证「拖到组内某一行上」与「拖到别处」的区别 */
const GROUP_A_IDS = ['session-3', 'session-5']

/** 分组「group-b」里的会话 */
const GROUP_B_IDS = ['session-4']

const ALL_IDS = [...LOOSE_IDS, ...GROUP_A_IDS, ...GROUP_B_IDS]

/** 工作区快照 */
function workspaceState(): Record<string, unknown> {
  return {
    items: [
      {
        workspaceId: 'ws-1',
        path: '/tmp/ws-1',
        title: 'ws-1',
        sessionIds: ALL_IDS,
        createdAt: new Date(2026, 0, 1).toISOString(),
        updatedAt: new Date(2026, 0, 1).toISOString(),
      },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    phase: 'ready',
  }
}

/** 会话快照：时间序与官方集合顺序刻意相同，这一组用例不关心两者的区别 */
function sessionState(): Record<string, unknown> {
  const byId: Record<string, unknown> = {}
  for (const [index, id] of ALL_IDS.entries()) byId[id] = summary(id, 10_000 - index * 1_000)
  return { ids: ALL_IDS, byId, phase: 'ready' }
}

const SNAPSHOT = snapshot({
  byWorkspace: {
    'ws-1': [
      { id: 'group-a', name: '分组甲', sessionIds: GROUP_A_IDS },
      { id: 'group-b', name: '分组乙', sessionIds: GROUP_B_IDS },
    ],
  },
})

/**
 * 区域 props，记下收到的三类写入
 * @param moves - 收到的 `moveSession` 调用，逐条记下三个实参
 * @param orders - 收到的分组排序调用，逐条记下实参
 * @param slots - 收到的手动顺序写入，逐条记下段键与整份顺序
 */
function props(
  moves: string[][],
  orders: string[][] = [],
  slots: [string, readonly string[]][] = [],
  view?: ReturnType<typeof storeViewModeProps>,
): WorkspaceGroupsProps {
  // 两份快照在这里建好、每次渲染交出同一份引用：选择器每次新建对象会让下游的 memo
  // 与 effect 依赖每渲染都换引用，于是「派生 → 写入 → 重渲染」一路自激
  const state = workspaceState()
  const sessions = sessionState()
  return regionProps({
    useWorkspaces: ((select: (s: unknown) => unknown) => select(state)) as never,
    useSessions: ((select: (s: unknown) => unknown) => select(sessions)) as never,
    loadGroups: async () => SNAPSHOT,
    createGroup: async () => SNAPSHOT,
    renameGroup: async () => SNAPSHOT,
    deleteGroup: async () => SNAPSHOT,
    moveSession: async (workspaceId: string, sessionId: string, groupId: string) => {
      moves.push([workspaceId, sessionId, groupId])
      return SNAPSHOT
    },
    setSegmentOrder: async (key: string, order: readonly string[]) => {
      slots.push([key, order])
      return SNAPSHOT
    },
    moveGroupBefore: async (
      workspaceId: string,
      groupId: string,
      beforeGroupId: string | undefined,
    ) => {
      // 缺席的锚点在数组里补成空串：`toEqual` 比不出数组元素的「缺席」
      orders.push([workspaceId, groupId, beforeGroupId ?? ''])
      return SNAPSHOT
    },
    moveVirtualWorkspaceBefore: async (groupId: string, beforeGroupId: string | undefined) => {
      orders.push(['', groupId, beforeGroupId ?? ''])
      return SNAPSHOT
    },
    // 这一组用例只验会话归组，其余写入不换快照
    createVirtualWorkspace: async () => SNAPSHOT,
    renameVirtualWorkspace: async () => SNAPSHOT,
    deleteVirtualWorkspace: async () => SNAPSHOT,
    moveWorkspace: async () => SNAPSHOT,
    nestWorkspaces: async () => SNAPSHOT,
    unnestWorkspaces: async () => SNAPSHOT,
    setNested: async () => SNAPSHOT,
    forgetWorkspace: async () => SNAPSHOT,
    focusEntry: async () => SNAPSHOT,
    togglePinned: async () => SNAPSHOT,
    ...(view ?? {}),
  })
}

/** 挂载区域并交出容器与收到的三类写入 */
async function mount(): Promise<{
  container: HTMLElement
  root: Awaited<ReturnType<typeof mountRegion>>['root']
  moves: string[][]
  orders: string[][]
  slots: [string, readonly string[]][]
}> {
  const moves: string[][] = []
  const orders: string[][] = []
  const slots: [string, readonly string[]][] = []
  const { container, root } = await mountRegion(props(moves, orders, slots))
  return { container, root, moves, orders, slots }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('dragging a session into a group', () => {
  it('moves a loose session into the group it was dropped on', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBe('inside')
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })

  it('takes a grouped session back out when it lands on the loose stretch', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'loose/ws-1')

    fire(row(container, 'session-3'), 'dragstart')
    fire(target, 'dragover')
    // 框套住的是这一段所在的工作区，不是这一段自己：会话不是容器
    // 未归组段也只是工作区体内的一截，落进去等于回到那个工作区
    expect(target.getAttribute('data-wg-drop')).toBeNull()
    const block = container.querySelector('[data-wg-dnd-region="workspaceBlock/ws-1"]')
    expect(block?.getAttribute('data-wg-drop')).toBe('inside')
    expect(block?.contains(target)).toBe(true)
    fire(target, 'drop')
    await flush()

    // 空串的分组 id 就是「移出分组」，与归组菜单走同一个宿主方法
    expect(moves).toEqual([['ws-1', 'session-3', '']])
    await act(async () => root.unmount())
  })

  it('moves a session between two groups', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-b')

    fire(row(container, 'session-3'), 'dragstart')
    fire(target, 'dragover')
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-3', 'group-b']])
    await act(async () => root.unmount())
  })

  it('reads a row inside another group as that whole group', async () => {
    // 组内会话行不带区域键，命中的是包着它们的整块分组那一格：落到行上读作归组
    const { container, root, moves } = await mount()
    const block = zone(container, 'sessionGroup/ws-1/group-a')
    const inner = row(container, 'session-3')

    fire(row(container, 'session-1'), 'dragstart')
    fire(inner, 'dragover')

    // 命中层从事件目标向上走，走到整块分组那一格才停，标记因此画在块上
    expect(inner.getAttribute('data-wg-drop')).toBeNull()
    expect(block.getAttribute('data-wg-drop')).toBe('inside')
    fire(inner, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })

  it('draws one ring for the block when the pointer sits on its head', async () => {
    // 分组头与整块分组是两格但同一份提交，用户看到的是一件事，因此只该出现一圈
    // 命中层停在头那一格上，标记要外扩到底下那一整块，而不是只描住头这一行
    const { container, root } = await mount()
    const block = zone(container, 'sessionGroup/ws-1/group-a')
    const head = zone(container, 'groupHead/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(head, 'dragover')

    expect(block.getAttribute('data-wg-drop')).toBe('inside')
    expect(head.getAttribute('data-wg-drop')).toBeNull()
    expect(container.querySelectorAll('[data-wg-drop]')).toHaveLength(1)
    await act(async () => root.unmount())
  })

  it('reads a drop on the group block itself as joining that group', async () => {
    // 块上仍读作整块归组：没有落到某一行上时（分组体留白、空分组），用户要的是归组而不是某个位次
    const { container, root, moves, orders, slots } = await mount()
    const block = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(block, 'dragover')
    expect(block.getAttribute('data-wg-drop')).toBe('inside')
    fire(block, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
    // 归组不动顺序位，也不动分组顺序：这一步要的是归属
    expect(orders).toEqual([])
    expect(slots).toEqual([])
  })
})

describe('the workspace title row as a landing', () => {
  it('takes a grouped session back out when it lands on the title row', async () => {
    // 标题行是目录性质的落点：拖到它上面与拖到未归组段上是同一件事
    const { container, root, moves } = await mount()
    const title = zone(container, 'workspaceHead/ws-1')

    fire(row(container, 'session-3'), 'dragstart')
    fire(title, 'dragover')
    // 与未归组段同一份提交，落点单位因此也是同一个工作区块
    const block = container.querySelector('[data-wg-drop="inside"]')
    expect(block?.getAttribute('data-wg-dnd-region')).toBe('workspaceBlock/ws-1')
    expect(block?.contains(title)).toBe(true)
    fire(title, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-3', '']])
    await act(async () => root.unmount())
  })

  it('leaves an ungrouped session on its own title row with no landing', async () => {
    // 已在未归组段时那是原地投放：整块与标题行两格都不进计划
    const { container, root, moves } = await mount()
    const title = zone(container, 'workspaceHead/ws-1')

    fire(row(container, 'session-1'), 'dragstart')
    fire(title, 'dragover')

    expect(title.getAttribute('data-wg-drop')).toBeNull()
    fire(title, 'drop')
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('landings that change nothing', () => {
  it('marks and moves nothing when a loose session lands back on the loose stretch', async () => {
    // 原地投放不收进计划：查不到这一格，因此既不标记也不提交
    const { container, root, moves } = await mount()
    const target = zone(container, 'loose/ws-1')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBeNull()
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })

  it('marks and moves nothing when a grouped session lands back on its own group', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-3'), 'dragstart')
    fire(target, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBeNull()
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('the marker while the pointer moves', () => {
  it('clears the marker once the pointer leaves every zone', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBe('inside')

    // 划到区域之外：标记撤掉，但监听还挂着
    fire(document.body, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBeNull()
    await act(async () => root.unmount())
    expect(moves).toEqual([])
  })

  it('asks the browser for a move drop effect while the pointer is over a zone', async () => {
    // 松手能不能落下由 `dataTransfer.dropEffect` 决定，`preventDefault()` 只表示「我接受」
    // 停在 `none` 时浏览器不派 `drop`：界面上框与线都画着，松手却什么都不发生
    // 症状与「拖到空白处」无法区分，因此这条要钉住那个赋值本身
    const { container, root } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    const event = transferable(new Event('dragover', { bubbles: true }))
    Object.defineProperties(event, { clientX: { value: 0 }, clientY: { value: 0 } })
    act(() => {
      target.dispatchEvent(event)
    })
    const effect = (event as unknown as { dataTransfer: { dropEffect: string } }).dataTransfer.dropEffect

    expect(effect).toBe('move')
    await act(async () => root.unmount())
  })

  it('still commits when the pointer leaves the zone before releasing', async () => {
    // 用户常见的走法：先把指针挪到目标上确认标记，再放手（放手时指针可能已经偏出那一格）
    // 提交用的是上一次命中算出的落点，因此这一条必须仍然落进那个分组
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    expect(target.getAttribute('data-wg-drop')).toBe('inside')

    fire(document.body, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })

  it('keeps the marker on one zone only as the pointer crosses two of them', async () => {
    const { container, root } = await mount()
    const first = zone(container, 'sessionGroup/ws-1/group-a')
    const second = zone(container, 'sessionGroup/ws-1/group-b')

    fire(row(container, 'session-1'), 'dragstart')
    fire(first, 'dragover')
    expect(first.getAttribute('data-wg-drop')).toBe('inside')

    fire(second, 'dragover')
    // 同一时刻只该有一处落点：前一处要撤掉，否则界面上会同时亮两块
    expect(first.getAttribute('data-wg-drop')).toBeNull()
    expect(second.getAttribute('data-wg-drop')).toBe('inside')
    await act(async () => root.unmount())
  })

  it('clears the marker and the listeners when the drag ends', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    fire(row(container, 'session-1'), 'dragend')

    expect(target.getAttribute('data-wg-drop')).toBeNull()
    // 拖拽结束后手势层已经摘掉监听，再落的 `drop` 什么也不做
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('a zone this drag does not accept', () => {
  it('leaves a zone outside the plan unmarked and uncommitted', async () => {
    // 这条会话属于未归组段：它自己的那一段不在计划里，而两个分组头都在
    // 反过来，拖「分组甲」里那条会话时，计划里仍没有未归组段之外的第三处可落
    const { container, root, moves } = await mount()
    const own = zone(container, 'loose/ws-1')

    fire(row(container, 'session-1'), 'dragstart')
    fire(own, 'dragover')
    fire(own, 'drop')
    await flush()

    expect(own.getAttribute('data-wg-drop')).toBeNull()
    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })

  it('leaves every zone untouched while no drag is running', async () => {
    const { container, root, moves, slots } = await mount()

    for (const element of Array.from(container.querySelectorAll<HTMLElement>('[data-wg-dnd]'))) {
      expect(element.getAttribute('data-wg-drop')).toBeNull()
      fire(element, 'dragover')
      expect(element.getAttribute('data-wg-drop')).toBeNull()
    }
    await flush()

    expect(moves).toEqual([])
    // 没有计划时命中层连区域都认不出来，顺序位自然也不该被写
    expect(slots).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('releasing after the browser gave up the target', () => {
  it('commits on release when no drop arrives but the pointer had settled on a landing', async () => {
    // 浏览器在指针静止期间会放弃当前目标：此后一个事件也不派，松手也不派 drop
    // 界面上框和线都还在，用户看到的是一次正常的投放，因此松手仍然要提交
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')
    const transfer = sharedTransfer()

    fire(row(container, 'session-1'), 'dragstart', 0, transfer)
    fire(target, 'dragover', 0, transfer)
    // dragover 里本包把 dropEffect 写成 move，浏览器据此判定这一次可以放下
    expect(transfer.dropEffect).toBe('move')
    fire(row(container, 'session-1'), 'dragend', 0, transfer)
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })

  it('does not commit when the drag was cancelled', async () => {
    // 按 Esc 取消时浏览器把 dropEffect 重置成 none，这是「用户不要这一次」的唯一信号
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')
    const transfer = sharedTransfer()

    fire(row(container, 'session-1'), 'dragstart', 0, transfer)
    fire(target, 'dragover', 0, transfer)
    // 取消：浏览器在派 dragend 之前把它还原
    transfer.dropEffect = 'none'
    fire(row(container, 'session-1'), 'dragend', 0, transfer)
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('a drop target outside the region', () => {
  it('leaves the drop effect to the target off this region', async () => {
    // 外部会话放置目标（输入框引用、右侧栏打开）在自己的元素上把 dropEffect 写成 copy
    // 本包的监听只认自己那一片，划到外面时既不 preventDefault 也不改 dropEffect
    const { container, root } = await mount()
    const transfer = sharedTransfer()
    const outside = document.createElement('div')
    document.body.append(outside)
    const event = withTransfer(new Event('dragover', { bubbles: true }), transfer)

    fire(row(container, 'session-1'), 'dragstart', 0, transfer)
    act(() => {
      outside.dispatchEvent(event)
    })

    expect(event.defaultPrevented).toBe(false)
    expect(transfer.dropEffect).toBe('none')
    fire(row(container, 'session-1'), 'dragend', 0, transfer)
    await act(async () => root.unmount())
  })

  it('hands an accepted copy to the target instead of committing its own landing', async () => {
    // 外部 DropZone 原语拦下事件并 stopPropagation，还把 dropEffect 写成 copy
    // 源行在 dragend 看到 copy 就丢弃本包搬动，与官方会话行同一条取舍
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')
    const transfer = sharedTransfer()

    fire(row(container, 'session-1'), 'dragstart', 0, transfer)
    fire(target, 'dragover', 0, transfer)
    expect(target.getAttribute('data-wg-drop')).toBe('inside')
    // 外部放置目标接管这一次投放：dragend 到来前 dropEffect 已是 copy，drop 不再派给本包
    transfer.dropEffect = 'copy'
    fire(row(container, 'session-1'), 'dragend', 0, transfer)
    await flush()

    expect(moves).toEqual([])
    expect(target.getAttribute('data-wg-drop')).toBeNull()
    await act(async () => root.unmount())
  })

  it('does not commit a drop another handler already prevented', async () => {
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')
    const transfer = sharedTransfer()
    const prevent = (event: Event): void => { event.preventDefault() }
    target.addEventListener('drop', prevent)
    const drop = withTransfer(new Event('drop', { bubbles: true, cancelable: true }), transfer)

    fire(row(container, 'session-1'), 'dragstart', 0, transfer)
    fire(target, 'dragover', 0, transfer)
    act(() => {
      target.dispatchEvent(drop)
    })
    // 外部处理者拦下了这次投放，但没把 dropEffect 改成 copy：本包不能跟着再交一次
    expect(drop.defaultPrevented).toBe(true)
    fire(row(container, 'session-1'), 'dragend', 0, transfer)
    await flush()

    expect(moves).toEqual([])
    await act(async () => root.unmount())
  })
})

describe('committing exactly once', () => {
  it('commits once when drop bubbles twice', async () => {
    // 嵌套区域里内层与外层都会收到同一次冒泡，提交只该发生一次
    const { container, root, moves } = await mount()
    const target = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-1'), 'dragstart')
    fire(target, 'dragover')
    fire(target, 'drop')
    fire(target, 'drop')
    await flush()

    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })

  it('commits once when two zones of the same drag each get a drop', async () => {
    const { container, root, moves } = await mount()
    const first = zone(container, 'sessionGroup/ws-1/group-a')
    const second = zone(container, 'sessionGroup/ws-1/group-b')

    fire(row(container, 'session-1'), 'dragstart')
    fire(first, 'dragover')
    fire(first, 'drop')
    fire(second, 'dragover')
    fire(second, 'drop')
    await flush()

    // 第一次提交已经结束这场拖拽，第二次落在别处的 `drop` 不该再写一遍
    expect(moves).toEqual([['ws-1', 'session-1', 'group-a']])
    await act(async () => root.unmount())
  })
})

describe('the guide to what this drag can reach', () => {
  it('dims the stretch that cannot take the session and leaves the reachable ones plain', async () => {
    // 引导按「压淡够不着的」做：够得着的保持原样，一次拖拽里界面因此不会被涂成一片
    const { container, root } = await mount()
    const own = zone(container, 'sessionGroup/ws-1/group-a')
    const other = zone(container, 'sessionGroup/ws-1/group-b')

    // 来源是 group-a 里的一条：group-a 自己拖回去是原地投放，因此不进计划、该压淡
    fire(row(container, 'session-3'), 'dragstart')

    expect(own.getAttribute('data-wg-dnd-dim')).toBe('')
    expect(other.getAttribute('data-wg-dnd-dim')).toBeNull()
    await act(async () => root.unmount())
  })

  it('leaves every stretch plain when the drag reaches all of them', async () => {
    // 未归组那一条能落进任何一个分组，因此两个分组块都不该压淡
    const { container, root } = await mount()

    fire(row(container, 'session-1'), 'dragstart')

    expect(zone(container, 'sessionGroup/ws-1/group-a').getAttribute('data-wg-dnd-dim')).toBeNull()
    expect(zone(container, 'sessionGroup/ws-1/group-b').getAttribute('data-wg-dnd-dim')).toBeNull()
    await act(async () => root.unmount())
  })

  it('marks nothing while no drag is running', async () => {
    const { container, root } = await mount()

    expect(container.querySelectorAll('[data-wg-dnd-dim]').length).toBe(0)
    await act(async () => root.unmount())
  })

  it('clears every guide when the drag ends', async () => {
    const { container, root } = await mount()
    const own = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-3'), 'dragstart')
    expect(own.getAttribute('data-wg-dnd-dim')).toBe('')

    fire(row(container, 'session-3'), 'dragend')

    expect(own.getAttribute('data-wg-dnd-dim')).toBeNull()
    await act(async () => root.unmount())
  })

  it('clears every guide once the landing is committed', async () => {
    // 提交之后拖拽即告结束，引导不该留在界面上
    const { container, root } = await mount()
    const own = zone(container, 'sessionGroup/ws-1/group-a')

    fire(row(container, 'session-3'), 'dragstart')
    fire(zone(container, 'sessionGroup/ws-1/group-b'), 'dragover')
    fire(zone(container, 'sessionGroup/ws-1/group-b'), 'drop')
    await flush()

    expect(own.getAttribute('data-wg-dnd-dim')).toBeNull()
    await act(async () => root.unmount())
  })
})

describe('two regions sharing one document', () => {
  it('lets each instance drag on its own without borrowing the other listeners', async () => {
    // 侧边栏与对照 tab 双开：两者共享同一个 `document`
    // 所有权由模块级单例表达——没调过 `beginDrag` 的那个实例监听根本不存在，因此不抢事件
    const movesA: string[][] = []
    const movesB: string[][] = []
    const containerA = document.createElement('div')
    const containerB = document.createElement('div')
    document.body.append(containerA, containerB)
    const rootA = createRoot(containerA)
    const rootB = createRoot(containerB)
    await act(async () => {
      rootA.render(React.createElement(WorkspaceGroupsRegion, props(movesA)))
      rootB.render(React.createElement(WorkspaceGroupsRegion, props(movesB)))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const targetB = zone(containerB, 'sessionGroup/ws-1/group-a')

    // 在 A 里拖起，指针却划过 B 的区域：B 的落点不该亮起来
    fire(row(containerA, 'session-1'), 'dragstart')
    fire(targetB, 'dragover')
    expect(targetB.getAttribute('data-wg-drop')).toBeNull()

    // 同一场拖拽的 `drop` 落在 B 上：A 持有计划，但事件目标不在 A 那一片里，因此什么也不写
    fire(targetB, 'drop')
    await flush()
    expect(movesA).toEqual([])
    expect(movesB).toEqual([])

    // 对照：A 自己那一片上的同一个区域照常接得住，上面那次落空不是「机制整个没跑」
    const targetA = zone(containerA, 'sessionGroup/ws-1/group-a')
    fire(row(containerA, 'session-1'), 'dragstart')
    fire(targetA, 'dragover')
    expect(targetA.getAttribute('data-wg-drop')).toBe('inside')
    fire(targetA, 'drop')
    await flush()
    expect(movesA).toEqual([['ws-1', 'session-1', 'group-a']])
    expect(movesB).toEqual([])

    await act(async () => rootA.unmount())
    await act(async () => rootB.unmount())
  })

  it('keeps each instance away from the other one markers', async () => {
    // 两个实例各自的清理只碰自己画过的元素：清整份文档会把另一边正画着的标记擦掉
    const containerA = document.createElement('div')
    const containerB = document.createElement('div')
    document.body.append(containerA, containerB)
    const rootA = createRoot(containerA)
    const rootB = createRoot(containerB)
    await act(async () => {
      rootA.render(React.createElement(WorkspaceGroupsRegion, props([])))
      rootB.render(React.createElement(WorkspaceGroupsRegion, props([])))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const targetA = zone(containerA, 'sessionGroup/ws-1/group-a')
    const targetB = zone(containerB, 'sessionGroup/ws-1/group-a')

    // A 拖起并标上，随后 B 拖起并标上：两边的标记各自成立
    fire(row(containerA, 'session-1'), 'dragstart')
    fire(targetA, 'dragover')
    expect(targetA.getAttribute('data-wg-drop')).toBe('inside')

    fire(row(containerB, 'session-1'), 'dragstart')
    fire(targetB, 'dragover')
    expect(targetB.getAttribute('data-wg-drop')).toBe('inside')
    // 后到的 `beginDrag` 覆盖先到的，A 那一场跟着作废，它画的标记一并撤掉
    expect(targetA.getAttribute('data-wg-drop')).toBeNull()

    await act(async () => rootA.unmount())
    await act(async () => rootB.unmount())
  })
})

describe('the markup the mechanism puts on rows and zones', () => {
  it('names the container each session row sits in', async () => {
    const { container, root } = await mount()

    expect(zone(container, 'sessionGroup/ws-1/group-a')).not.toBeNull()
    expect(zone(container, 'sessionGroup/ws-1/group-b')).not.toBeNull()
    expect(zone(container, 'loose/ws-1')).not.toBeNull()
    // 标题行自己带一格：它是目录性质的落点，会话计划里也收它
    expect(zone(container, 'workspaceHead/ws-1')).not.toBeNull()
    // 会话行自身不带区域键：落到行上会一路走到包着它的容器那一格
    expect(row(container, 'session-3').getAttribute('data-wg-dnd')).toBeNull()
    // 区域键在拖拽之外也不变：DOM 完全被动，含义由计划决定
    expect(zone(container, 'sessionGroup/ws-1/group-a').getAttribute('data-wg-drop')).toBeNull()
    await act(async () => root.unmount())
  })

  it('marks the scrolling stretch so a drag can pull it along', async () => {
    // 标记少了这一格，拖拽期间就没有容器可滚，长列表翻不到另一头，而界面上不会报任何错
    const { container, root } = await mount()

    const scrollers = container.querySelectorAll('[data-wg-dnd-scroll]')
    expect(scrollers.length).toBeGreaterThan(0)
    // 会话列表是那个可滚的容器，区域键也挂在它上面
    expect(zone(container, 'root').getAttribute('data-wg-dnd-scroll')).toBe('')
    await act(async () => root.unmount())
  })

  it('marks a session row draggable and names its row id', async () => {
    const { container, root } = await mount()

    expect(row(container, 'session-1').getAttribute('draggable')).toBe('true')
    expect(row(container, 'session-3').getAttribute('draggable')).toBe('true')
    await act(async () => root.unmount())
  })

  it('writes the official session payload on a movable session row', async () => {
    const { container, root } = await mount()
    const event = transferable(new Event('dragstart', { bubbles: true }))

    act(() => {
      row(container, 'session-1').dispatchEvent(event)
    })

    // 外部会话放置目标读 application/x-dsh-session 才提供落点，text/plain 是官方给可搬动的行附带的第二份
    const transferred = event as unknown as {
      dataTransfer: { effectAllowed: string; getData: (format: string) => string }
    }
    expect(transferred.dataTransfer.effectAllowed).toBe('copyMove')
    expect(transferred.dataTransfer.getData('application/x-dsh-session')).toBe('session-1')
    expect(transferred.dataTransfer.getData('text/plain')).toBe('session-1')
    fire(row(container, 'session-1'), 'dragend')
    await act(async () => root.unmount())
  })

  it('writes the official session payload on a row that only serves as a copy source', async () => {
    const { container, root } = await mountRegion(
      props([], [], [], storeViewModeProps(viewModeStoreStub('flat'))),
    )
    const flatRow = container.querySelector<HTMLElement>('.flatList [draggable="true"]')
    expect(flatRow).not.toBeNull()
    const event = transferable(new Event('dragstart', { bubbles: true }))

    act(() => {
      flatRow?.dispatchEvent(event)
    })

    // 平铺列表的行没有本包落点，但仍按官方给不可重排的会话行写法：只允许 copy，不写 text/plain
    const transferred = event as unknown as {
      dataTransfer: { effectAllowed: string; getData: (format: string) => string }
    }
    expect(transferred.dataTransfer.effectAllowed).toBe('copy')
    expect(transferred.dataTransfer.getData('application/x-dsh-session')).toBe('session-1')
    expect(transferred.dataTransfer.getData('text/plain')).toBe('')
    await act(async () => root.unmount())
  })

  it('writes the workspace payload the same way the official workspace row does', async () => {
    const { container, root } = await mount()
    const workspaceRow = row(container, 'ws-1')
    const event = transferable(new Event('dragstart', { bubbles: true }))

    act(() => {
      workspaceRow.dispatchEvent(event)
    })

    const transferred = event as unknown as {
      dataTransfer: { effectAllowed: string; getData: (format: string) => string }
    }
    expect(transferred.dataTransfer.effectAllowed).toBe('move')
    expect(transferred.dataTransfer.getData('text/plain')).toBe('ws-1')
    await act(async () => root.unmount())
  })

  it('fades the row being dragged and restores it when the drag ends', async () => {
    const { container, root } = await mount()
    const dragged = row(container, 'session-1')

    expect(dragged.hasAttribute('data-wg-dragging')).toBe(false)
    fire(dragged, 'dragstart')
    expect(row(container, 'session-1').hasAttribute('data-wg-dragging')).toBe(true)
    // 只有被拖的那一行画淡
    expect(row(container, 'session-2').hasAttribute('data-wg-dragging')).toBe(false)

    fire(row(container, 'session-1'), 'dragend')
    expect(row(container, 'session-1').hasAttribute('data-wg-dragging')).toBe(false)
    await act(async () => root.unmount())
  })
})
