import { create } from 'zustand'
import type { MascotBadge } from '../components/mascot/ZhuaMascot'
import { detectJobSettlements, isActiveJobStatus, snapshotJobStatuses } from '../features/vk/jobNotifications'
import type { VkJobRow } from '../host/vkClient'

/** 桌面爪爪的状态。浏览器预览里直接 usePet.setState 就能摆出各种样子。 */
export type PetState = {
  /** 有解析任务在排队或进行 */
  working: boolean
  /** 没人理、也没任务,睡着了 */
  asleep: boolean
  /** 提醒点;单击爪爪或主窗口回来时清掉 */
  badge: MascotBadge
  /** 窗口收起了(或正在收起):爪爪不画、不查任务 */
  away: boolean
}

export const usePet = create<PetState>(() => ({ working: false, asleep: false, badge: 'none', away: false }))

export type PetJobOutcome = 'done' | 'failed'

/** 新落定的任务换成提醒点:失败的红点压过完成的绿点,直到被清掉。 */
export function nextBadge(current: MascotBadge, outcome: PetJobOutcome): MascotBadge {
  return outcome === 'failed' || current === 'failed' ? 'failed' : 'done'
}

/**
 * 一次轮询的结论:还有没有任务在跑;上次还在跑、这次落定的任务里有没有失败的。
 * 用户自己中断的不算;没有上次的快照(刚出场)时只记下快照,不报落定。
 */
export function readJobs(previous: ReadonlyMap<string, string> | null, rows: readonly VkJobRow[]) {
  const settlements = detectJobSettlements(previous, rows)
  const outcome: PetJobOutcome | null = settlements.length === 0
    ? null
    : settlements.some((settlement) => settlement.outcome === 'failed') ? 'failed' : 'done'
  return {
    snapshot: snapshotJobStatuses(rows),
    working: rows.some((row) => isActiveJobStatus(row.status)),
    outcome,
  }
}
