/**
 * 行拖拽写入 dataTransfer 的载荷
 *
 * 会话行沿用官方 workspace 的协议：写入 `application/x-dsh-session`，值为会话 id
 * 可被本包搬动的会话行同时允许 copy 与 move，并额外写 `text/plain`；只作复制来源时只允许 copy
 * 工作区行按官方工作区行的做法写 `text/plain`（值为工作区 id）并只允许 move
 * 会话分组与工作区分组没有官方对应项，同样写 `text/plain`，值为分组 id
 *
 * 外部会话放置目标（输入框引用、右侧栏打开）读到 `application/x-dsh-session` 后才提供落点
 * 它们接受时把 `dropEffect` 写成 copy，源行据此丢弃本次搬动
 *
 * 纯逻辑，不碰 React、不碰 DOM
 */
import type { SessionDragType } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { DragSource } from './protocol.ts'

/** 官方会话行拖拽的数据类型，与官方 workspace 的声明同值 */
export const SESSION_DRAG_TYPE: SessionDragType = 'application/x-dsh-session'

/** 拖拽起手处会写到的那两格 */
export interface DragTransfer {
  effectAllowed: string
  setData: (format: string, value: string) => void
}

/**
 * 写入一条会话行的拖拽载荷
 * @param transfer - 事件上的 dataTransfer
 * @param sessionId - 被拖的会话 id
 * @param movable - 这一行能否被本包搬动；不能时只作复制来源
 */
export function writeSessionTransfer(
  transfer: DragTransfer,
  sessionId: string,
  movable: boolean,
): void {
  transfer.effectAllowed = movable ? 'copyMove' : 'copy'
  transfer.setData(SESSION_DRAG_TYPE, sessionId)
  if (movable) transfer.setData('text/plain', sessionId)
}

/**
 * 写入工作区、会话分组或工作区分组的拖拽载荷
 * @param transfer - 事件上的 dataTransfer
 * @param value - `text/plain` 的值
 */
export function writeItemTransfer(transfer: DragTransfer, value: string): void {
  transfer.effectAllowed = 'move'
  transfer.setData('text/plain', value)
}

/**
 * 按被拖对象的类别写入载荷
 * @param transfer - 事件上的 dataTransfer
 * @param source - 这次拖拽的来源
 */
export function writeSourceTransfer(transfer: DragTransfer, source: DragSource): void {
  if (source.kind === 'session') {
    writeSessionTransfer(transfer, source.id, true)
    return
  }
  if (source.kind === 'workspace') {
    writeItemTransfer(transfer, source.id)
    return
  }
  writeItemTransfer(transfer, source.groupId)
}
