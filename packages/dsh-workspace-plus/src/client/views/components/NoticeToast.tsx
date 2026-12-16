/**
 * 操作结果的那一条提示
 *
 * 复制与归档的结果都写进同一份通知源，这个组件是唯一订阅那个源的地方，因此同一时刻至多只有一条提示
 *
 * 订阅留在这里而不是区域组件里：区域组件订阅会让整片列表随每次通知重渲染，而这个浮层是叶子
 *
 * 与官方 `RowActionToast` 同一分工：官方也是在 frame 级的 `shell.overlay` 上挂一个宿主订阅 `rowToast`
 */
import { useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { IconWarningOutlineRegular, Toast } from '../../runtime.ts'
import type { NoticeHandle } from '../../notice.ts'

export interface NoticeToastProps {
  /** 操作结果的通知源，读与清场都在它身上 */
  source: NoticeHandle
}

/**
 * 渲染那条提示
 *
 * 成功走 `tone: 'success'`（原语自己画字形），失败挂警告图标，与官方那两条提示同一做法
 * 没有通知时什么都不渲染
 */
export function NoticeToast({ source }: NoticeToastProps): ReactElement | null {
  const notice = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  if (notice === null) return null
  return (
    <Toast
      key={notice.seq}
      text={notice.text}
      {...(notice.ok ? { tone: 'success' } : { icon: <IconWarningOutlineRegular /> })}
      onDone={source.dismiss}
    />
  )
}
