/**
 * 操作结果提示的通知源
 *
 * 复制、归档等动作的结果都写进同一份源，同一时刻至多显示一条提示
 * 源建在 React 之外：动作只负责写入，订阅它的提示组件负责渲染与清场
 *
 * 与官方 `ui-workspace` 的 `rowToast` 同一形态：一个快照存储加一个自增序号
 * 序号同时是提示的 key，再通知一次即换一次挂载，否则新文案不重放停留时长
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** 一条待显示的操作结果 */
export interface Notice {
  /** 要显示的文案 */
  text: string
  /** 写成成功还是失败，决定提示的语气 */
  ok: boolean
  /** 每次通知自增，同时是提示的 key */
  seq: number
}

/**
 * 通知源与它的读写入口
 *
 * 读那半边是 `ObservableSnapshot` 的形状，交进插槽的 inject 面后由订阅方直接拿它起订阅
 * 写那半边有通知与清场两个动作：写入方写一条新通知，提示自己消失时清掉它
 */
export interface NoticeHandle {
  getSnapshot: () => Notice | null
  subscribe: (listener: () => void) => () => void
  /**
   * 写一条通知
   * @param text - 要显示的文案
   * @param ok - 写成成功还是失败，决定提示的语气
   */
  notify: (text: string, ok: boolean) => void
  /** 清掉当前那条通知，提示自己消失时调它 */
  dismiss: () => void
}

/** 造一份操作结果通知源 */
export function createNotice(): NoticeHandle {
  const store = createSnapshotStore<Notice | null>(null)
  let seq = 0
  return {
    getSnapshot: () => store.getSnapshot(),
    subscribe: (listener) => store.subscribe(listener),
    notify: (text, ok) => {
      seq += 1
      store.set({ text, ok, seq })
    },
    dismiss: () => store.set(null),
  }
}
