/**
 * 操作结果通知源与复制动作的测试座位
 *
 * 生产上这两格由插槽注入（通知源是一份 React 之外的快照源，复制动作写它）
 * 直接渲染组件时要自己补上一份，与 `shellSeats()` 里其余几格同一分工
 *
 * 源用真的 `createNotice`（它只依赖基线替身里的快照存储），因此断言看到的是生产那套行为
 */
import { createNotice } from '../src/client/notice.ts'
import { createCopyId } from '../src/client/copyId.ts'
import type { CopyId } from '../src/client/copyId.ts'
import type { WorkspaceGroupsProps } from '../src/client/views/WorkspaceGroupsRegion.tsx'

/** 失败文案与字典同值，语言包替身里那一键来自官方 toast.sessionIdCopyFailed */
const FAILURE = '复制失败，请重试'

/** 造一份座位：每次调用一份独立实例，与生产「整片区域一个源」同构 */
export function copySeats(): Pick<WorkspaceGroupsProps, 'notice' | 'copyId'> {
  const notice = createNotice()
  return { notice, copyId: createCopyId(notice, () => FAILURE) }
}

/**
 * 直接渲染单个组件时用的复制动作
 *
 * 组件收的是复制动作而不是整份源，因此这一格从座位里摘出来
 */
export function copyAction(): CopyId {
  return copySeats().copyId
}
