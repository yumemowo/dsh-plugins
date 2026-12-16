/**
 * 复制标识的动作
 *
 * 复制只是一次 `writeClipboard` 调用，与 React 无关
 * 结果写进传入的通知源，提示由订阅那份源的组件渲染
 */
import { writeClipboard } from './runtime.ts'
import type { NoticeHandle } from './notice.ts'

/** 把一个标识写进剪贴板，并按成败报告提示文案 */
export type CopyId = (text: string, successText: string) => void

/**
 * 造一个复制动作
 * @param notice - 结果写入的通知源
 * @param failureText - 写失败时的提示文案，每次失败现取，语言切换后自然跟上
 */
export function createCopyId(
  notice: Pick<NoticeHandle, 'notify'>,
  failureText: () => string,
): CopyId {
  return (text, successText) => {
    void writeClipboard(text).then((ok) => {
      notice.notify(ok ? successText : failureText(), ok)
    })
  }
}
