/**
 * 行级操作结果的通知源
 *
 * 复制只是一次 `writeClipboard` 调用，与 React 无关；归档结果的提示也走同一份源
 * 需要共享的只有最近一条提示，以及由它生出的通知
 * 因此源建在 React 之外：行只拿到 `copy` 或 `notify` 这两个写入口，区域根部持整份句柄并订阅它渲染提示
 *
 * 与官方 `ui-workspace` 的 `rowToast` 同一形态：一个快照存储加一个自增序号
 * 序号同时是提示的 key，再通知一次即换一次挂载，否则新文案不重放停留时长
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { writeClipboard } from './runtime.ts'

/** 一条待显示的操作结果 */
export interface CopyNotice {
  /** 要显示的文案 */
  text: string
  /** 写成成功还是失败，决定提示的语气 */
  ok: boolean
  /** 每次通知自增，同时是提示的 key */
  seq: number
}

/**
 * 通知源与它的写入入口
 *
 * 读那半边是 `ObservableSnapshot` 的形状，交进插槽的 inject 面后由订阅方直接拿它起订阅
 * 写那半边有复制、通用通知与清场三个动作：谁持有它谁既能发起这些动作、又能收起那条提示
 */
export interface CopyNoticeHandle {
  getSnapshot: () => CopyNotice | null
  subscribe: (listener: () => void) => () => void
  /**
   * 复制一段文本，并按结果写一条通知
   * @param text - 要写进剪贴板的内容
   * @param successText - 写成成功时的提示文案
   */
  copy: (text: string, successText: string) => void
  /**
   * 直接写一条通知
   * @param text - 要显示的文案
   * @param ok - 写成成功还是失败，决定提示的语气
   */
  notify: (text: string, ok: boolean) => void
  /** 清掉当前那条通知，提示自己消失时调它 */
  dismiss: () => void
}

/**
 * 造一份操作结果通知源
 *
 * 一个区域一份：三处复制共用它，因此同一时刻至多只有一条提示
 * @param failureText - 写失败时的提示文案，每次失败现取，语言切换后自然跟上
 */
export function createCopyNotice(failureText: () => string): CopyNoticeHandle {
  const store = createSnapshotStore<CopyNotice | null>(null)
  let seq = 0
  const notify = (text: string, ok: boolean): void => {
    seq += 1
    store.set({ text, ok, seq })
  }
  return {
    getSnapshot: () => store.getSnapshot(),
    subscribe: (listener) => store.subscribe(listener),
    copy: (text, successText) => {
      void writeClipboard(text).then((ok) => {
        notify(ok ? successText : failureText(), ok)
      })
    },
    notify,
    dismiss: () => store.set(null),
  }
}
