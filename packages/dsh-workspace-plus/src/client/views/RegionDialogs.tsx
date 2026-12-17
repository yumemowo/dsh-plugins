/**
 * 区域对话框：四个草稿框、四个确认框与一次「是否聚焦到新工作区」的追问
 *
 * 这八个浮层互斥，任意时刻至多开一个。这条不变式由 `RegionOverlay` 这个可辨识联合承担
 * 而不是靠「Modal 挡住了第二个入口」——将来加入非 Modal 的浮层也不会同时开出两个
 *
 * 每一项都从草稿里取值提交，写盘前先收起对话框，再让宿主回的整份快照接管界面
 */
import type { ReactElement } from 'react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { OfficialSessionActions } from '../actions.ts'
import { archivableSessionIds } from '../data/sessions.ts'
import type { GroupNameDraft, VirtualWorkspaceNameDraft, WorkspaceNameDraft } from '../data/types.ts'
import type { WorkspaceGroupsSnapshot } from '../remote.ts'
import { useLocale } from '../hooks/useLocale.ts'
import { ConfirmDialog } from './components/dialogs/ConfirmDialog.tsx'
import { NameDialog } from './components/dialogs/NameDialog.tsx'

/**
 * 一次待确认的「把视图聚焦到新增的工作区」
 *
 * 只有新增工作区这一条路径用它：列表正聚焦在别的工作区上，而新工作区不会渲染在那一片里
 * 紧接着打开的新会话因此不在视野内，问一句要不要改换聚焦对象
 */
export interface FocusNewDraft {
  /** 新增的工作区 */
  workspaceId: string
  /** 它的 cwd，用户确认聚焦后据此展开它与它的父工作区链 */
  path: string
  /** 新增工作区的显示名，用于文案 */
  name: string
  /** 当前聚焦的工作区名，用于文案 */
  focusedLabel: string
}

/** 一个待删除的会话分组 */
export interface GroupDeleteTarget {
  workspaceId: string
  groupId: string
  label: string
  /** 删除前先归档组内会话，草稿里保存勾选状态 */
  archiveSessions?: boolean | undefined
}

/** 一个待删除的工作区 */
export interface WorkspaceDeleteTarget {
  workspaceId: string
  label: string
  /** 删除前先归档该工作区的全部会话，草稿里保存勾选状态 */
  archiveSessions?: boolean | undefined
}

/** 一个待删除的工作区分组 */
export interface VirtualWorkspaceDeleteTarget {
  groupId: string
  label: string
}

/**
 * 任意时刻至多开一个的区域浮层
 *
 * `kind` 既承担分派，也承担「这一格存在时其余格必然不存在」的类型保证
 * 三个草稿类型与 `data/types.ts` 同形但不同层级，加一个 `kind` 就能合进同一个状态槽
 */
export type RegionOverlay =
  | ({ kind: 'group-name' } & GroupNameDraft)
  | ({ kind: 'group-delete' } & GroupDeleteTarget)
  | ({ kind: 'virtual-workspace-name' } & VirtualWorkspaceNameDraft)
  | ({ kind: 'virtual-workspace-delete' } & VirtualWorkspaceDeleteTarget)
  | ({ kind: 'workspace-rename' } & WorkspaceNameDraft)
  | ({ kind: 'workspace-delete' } & WorkspaceDeleteTarget)
  | ({ kind: 'nested-off' })
  | ({ kind: 'focus-new' } & FocusNewDraft)

/** 对话框区消费的派生布局 */
export interface RegionDialogLayout {
  /** 真的聚焦在某一片内容上时，新建工作区分组没有可切的目的地，那个勾选项因此不渲染 */
  focused: boolean
  /** 关闭嵌套时会被解除嵌套的工作区名单 */
  groupedChildLabels: readonly string[]
}

/** 对话框区的提交入口，每个都按自己的浮层类型从草稿里取值 */
export interface RegionDialogActions {
  commitGroupNameDraft: () => void
  /** 提交删除分组；archiveSessions 为真时先归档组内会话 */
  commitGroupDelete: (archiveSessions: boolean) => void
  commitVirtualWorkspaceNameDraft: () => void
  commitVirtualWorkspaceDelete: () => void
  commitWorkspaceRename: () => void
  /** 提交删除工作区；archiveSessions 为真时先归档该工作区的全部会话 */
  commitWorkspaceDelete: (archiveSessions: boolean) => void
  commitNestedOff: () => void
  /** 提交一次「是否聚焦到新工作区」，为真表示把视图聚焦过去 */
  commitFocusNew: (focus: boolean) => void
}

interface RegionDialogsProps {
  overlay: RegionOverlay | null
  setOverlay: (next: RegionOverlay | null) => void
  layout: RegionDialogLayout
  /** 全部工作区视图，工作区改名要按它判断重名与「名字没变」 */
  workspaces: readonly WorkspaceView[]
  /** 分组元数据，删除确认框据此算出待归档的会话 */
  snapshot: WorkspaceGroupsSnapshot
  /** 会话列表，判断哪些会话仍然存在 */
  sessions: SessionListState
  /** 归档集合，已归档的会话不再重复归档 */
  archivedSessionIds: readonly string[]
  /** 当前对端能不能对一个会话调某个动作 */
  useSessionAccess?: ((sessionId: string, action: string) => boolean) | undefined
  /** 当前对端能不能对一个工作区调某个动作 */
  useWorkspaceAccess?: ((workspaceId: string, action: string) => boolean) | undefined
  official: OfficialSessionActions | undefined
  actions: RegionDialogActions
}

interface GroupDeleteConfirmProps {
  overlay: Extract<RegionOverlay, { kind: 'group-delete' }>
  setOverlay: (next: RegionOverlay | null) => void
  /** 组内仍存在且尚未归档的会话 id */
  sessionIds: readonly string[]
  useSessionAccess?: ((sessionId: string, action: string) => boolean) | undefined
  actions: RegionDialogActions
}

/**
 * 删除会话分组的确认框
 *
 * 勾选项按组内每条会话的归档权限与可用性决定能不能勾
 * 外面按 `sessionIds` 换 key 重挂，钩子调用次数因此在一次挂载内恒定
 * 逐条调用不能短路，否则权限变化时钩子次数跟着变
 */
function GroupDeleteConfirm({
  overlay, setOverlay, sessionIds, useSessionAccess, actions,
}: GroupDeleteConfirmProps): ReactElement {
  const { labels } = useLocale()
  const canArchiveSessions = sessionIds
    .map((sessionId) => useSessionAccess === undefined || useSessionAccess(sessionId, 'workspace/archiveSession'))
    .every((each) => each)
  const disabled = sessionIds.length === 0 || !canArchiveSessions
  const checked = !disabled && overlay.archiveSessions === true
  return (
    <ConfirmDialog
      title={labels.deleteGroup}
      description={labels.confirmDeleteGroup(overlay.label, checked)}
      check={{
        label: labels.archiveSessionsOnDeleteGroup,
        checked,
        disabled,
        onChange: (archiveSessions) => setOverlay({ ...overlay, archiveSessions }),
      }}
      confirmLabel={labels.deleteGroup}
      onConfirm={() => actions.commitGroupDelete(checked)}
      onClose={() => setOverlay(null)}
    />
  )
}

interface WorkspaceDeleteConfirmProps {
  overlay: Extract<RegionOverlay, { kind: 'workspace-delete' }>
  setOverlay: (next: RegionOverlay | null) => void
  /** 该工作区仍存在且尚未归档的会话 id */
  sessionIds: readonly string[]
  useWorkspaceAccess?: ((workspaceId: string, action: string) => boolean) | undefined
  actions: RegionDialogActions
}

/** 删除工作区的确认框，勾选项按工作区的归档权限与可用性决定能不能勾 */
function WorkspaceDeleteConfirm({
  overlay, setOverlay, sessionIds, useWorkspaceAccess, actions,
}: WorkspaceDeleteConfirmProps): ReactElement {
  const { labels } = useLocale()
  const allowed =
    useWorkspaceAccess === undefined ||
    useWorkspaceAccess(overlay.workspaceId, 'workspace/archiveAllSessions')
  const disabled = sessionIds.length === 0 || !allowed
  const checked = !disabled && overlay.archiveSessions === true
  return (
    <ConfirmDialog
      title={labels.deleteWorkspace}
      description={labels.confirmDeleteWorkspace(overlay.label, checked)}
      check={{
        label: labels.archiveSessionsOnDeleteWorkspace,
        checked,
        disabled,
        onChange: (archiveSessions) => setOverlay({ ...overlay, archiveSessions }),
      }}
      confirmLabel={labels.deleteWorkspace}
      onConfirm={() => actions.commitWorkspaceDelete(checked)}
      onClose={() => setOverlay(null)}
    />
  )
}

export function RegionDialogs(props: RegionDialogsProps): ReactElement {
  const { labels, t } = useLocale()
  const { official, overlay, setOverlay, actions } = props
  const officialRename = official?.labels.rename ?? t('ok')

  if (overlay === null) return <></>

  switch (overlay.kind) {
    case 'group-name': {
      return (
        <NameDialog
          title={overlay.groupId === '' ? labels.newGroup : labels.renameGroup}
          value={overlay.value}
          placeholder={labels.groupNamePrompt}
          // 新建走通用词的「确定」，改名用官方 workspace 语言包的短动词，与官方改名对话框同词
          confirmLabel={overlay.groupId === '' ? t('ok') : officialRename}
          confirmDisabled={overlay.value.trim() === ''}
          onValueChange={(value) => setOverlay({ ...overlay, value })}
          onConfirm={actions.commitGroupNameDraft}
          onClose={() => setOverlay(null)}
        />
      )
    }

    case 'virtual-workspace-name': {
      return (
        <NameDialog
          title={overlay.groupId === '' ? labels.newVirtualWorkspace : labels.renameVirtualWorkspace}
          value={overlay.value}
          placeholder={labels.virtualWorkspaceNamePrompt}
          confirmLabel={overlay.groupId === '' ? t('ok') : officialRename}
          confirmDisabled={overlay.value.trim() === ''}
          // 「切换到新工作区」只在当前不是「显示全部工作区」时才给：
          // 已经看着全部内容时没有可切的目的地，勾了也无事可做。改名时不出现（它不新建东西）
          check={
            overlay.groupId !== '' || !props.layout.focused
              ? undefined
              : {
                  label: labels.picker.followFocus,
                  checked: overlay.followFocus === true,
                  onChange: (followFocus) => setOverlay({ ...overlay, followFocus }),
                }
          }
          onValueChange={(value) => setOverlay({ ...overlay, value })}
          onConfirm={actions.commitVirtualWorkspaceNameDraft}
          onClose={() => setOverlay(null)}
        />
      )
    }

    case 'virtual-workspace-delete': {
      return (
        <ConfirmDialog
          title={labels.deleteVirtualWorkspace}
          description={labels.confirmDeleteVirtualWorkspace(overlay.label)}
          confirmLabel={labels.deleteVirtualWorkspace}
          onConfirm={actions.commitVirtualWorkspaceDelete}
          onClose={() => setOverlay(null)}
        />
      )
    }

    case 'workspace-rename': {
      const name = overlay.value.trim()
      // 待改的工作区名是否与另一个工作区撞名
      const conflict = props.workspaces.find(
        (item) => String(item.workspaceId) !== overlay.workspaceId && item.title === name,
      )?.title
      /** 工作区当前的名字，用于判断改名是否真的改变了内容 */
      const current =
        props.workspaces.find((item) => String(item.workspaceId) === overlay.workspaceId)?.title ?? ''
      return (
        <NameDialog
          title={labels.renameWorkspace}
          value={overlay.value}
          placeholder={labels.workspaceNamePrompt}
          confirmLabel={officialRename}
          confirmDisabled={name === '' || name === current || conflict !== undefined}
          error={conflict === undefined ? null : labels.workspaceConflict(conflict)}
          onValueChange={(value) => setOverlay({ ...overlay, value })}
          onConfirm={actions.commitWorkspaceRename}
          onClose={() => setOverlay(null)}
        />
      )
    }

    case 'group-delete': {
      const group = (props.snapshot.byWorkspace[overlay.workspaceId] ?? []).find(
        (each) => each.id === overlay.groupId,
      )
      const sessionIds = archivableSessionIds(
        group?.sessionIds ?? [],
        props.sessions,
        props.archivedSessionIds,
      )
      return (
        <GroupDeleteConfirm
          key={sessionIds.join('\u0000')}
          overlay={overlay}
          setOverlay={setOverlay}
          sessionIds={sessionIds}
          useSessionAccess={props.useSessionAccess}
          actions={actions}
        />
      )
    }

    case 'workspace-delete': {
      const workspace = props.workspaces.find(
        (item) => String(item.workspaceId) === overlay.workspaceId,
      )
      const sessionIds = archivableSessionIds(
        workspace?.sessionIds ?? [],
        props.sessions,
        props.archivedSessionIds,
      )
      return (
        <WorkspaceDeleteConfirm
          overlay={overlay}
          setOverlay={setOverlay}
          sessionIds={sessionIds}
          useWorkspaceAccess={props.useWorkspaceAccess}
          actions={actions}
        />
      )
    }

    case 'nested-off': {
      return (
        <ConfirmDialog
          title={labels.nested.disableTitle}
          description={labels.nested.disableDesc}
          items={props.layout.groupedChildLabels}
          confirmLabel={labels.nested.disable}
          danger
          onConfirm={actions.commitNestedOff}
          onClose={() => setOverlay(null)}
        />
      )
    }

    case 'focus-new': {
      return (
        <ConfirmDialog
          title={labels.picker.focusNewTitle(overlay.name)}
          description={labels.picker.focusNewDesc(overlay.name, overlay.focusedLabel)}
          confirmLabel={labels.picker.focusNewConfirm}
          onConfirm={() => actions.commitFocusNew(true)}
          onClose={() => actions.commitFocusNew(false)}
        />
      )
    }
  }
}
