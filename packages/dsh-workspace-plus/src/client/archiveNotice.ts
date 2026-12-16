/**
 * 归档结果的通知文案
 *
 * 归档提示复用官方工作区语言包的结果文案，成功数按单复数选键
 * 活动会话被拒与一般失败分别走官方对应的警告文案
 */
import type { ArchiveOutcome } from './actions.ts'
import type { CopyNoticeHandle } from './copyNotice.ts'
import type { WorkspaceTranslate } from './official.ts'

/**
 * 把一次归档结果写进通知源
 * @param notice - 通知源，只用到 `notify`
 * @param t - 官方 `workspace` 命名空间的翻译函数
 * @param outcome - 归档动作交回的结果
 */
export function notifyArchiveOutcome(
  notice: Pick<CopyNoticeHandle, 'notify'>,
  t: WorkspaceTranslate,
  outcome: ArchiveOutcome,
): void {
  if (outcome.kind === 'archived') {
    const text =
      outcome.count === 1
        ? t('toast.workspaceSessionsArchived.one', { n: outcome.count })
        : t('toast.workspaceSessionsArchived.other', { n: outcome.count })
    notice.notify(text, true)
    return
  }
  if (outcome.kind === 'active') {
    const text =
      outcome.count === 1
        ? t('toast.workspaceSessionsActive.one', { n: outcome.count })
        : t('toast.workspaceSessionsActive.other', { n: outcome.count })
    notice.notify(text, false)
    return
  }
  notice.notify(t('toast.workspaceSessionsArchiveFailed'), false)
}
