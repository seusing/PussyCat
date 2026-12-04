import type { VkJobRow } from '../host/vkClient'
import { nextBadge, readJobs } from './petStore'

const row = (job_id: string, status: string): VkJobRow => ({
  job_id,
  kind: 'request',
  status,
  submitted_at: '2026-12-04T10:00:00Z',
  finished_at: null,
  parent_job_id: null,
  cache_bypass: false,
})

describe('readJobs', () => {
  it('reports running jobs without settling anything on the first poll', () => {
    const update = readJobs(null, [row('a', 'running'), row('b', 'done')])
    expect(update.working).toBe(true)
    expect(update.outcome).toBeNull()
  })

  it('reports done when a running job finishes', () => {
    const first = readJobs(null, [row('a', 'running')])
    const update = readJobs(first.snapshot, [row('a', 'done')])
    expect(update.working).toBe(false)
    expect(update.outcome).toBe('done')
  })

  it('reports failed when any finished job failed', () => {
    const first = readJobs(null, [row('a', 'running'), row('b', 'running')])
    expect(readJobs(first.snapshot, [row('a', 'done'), row('b', 'failed')]).outcome).toBe('failed')
  })

  it('ignores jobs the user cancelled and jobs that were already finished', () => {
    const first = readJobs(null, [row('a', 'running'), row('b', 'done')])
    expect(readJobs(first.snapshot, [row('a', 'cancelled'), row('b', 'done')]).outcome).toBeNull()
  })
})

describe('nextBadge', () => {
  it('keeps a red dot over later successes', () => {
    expect(nextBadge('none', 'done')).toBe('done')
    expect(nextBadge('done', 'failed')).toBe('failed')
    expect(nextBadge('failed', 'done')).toBe('failed')
  })
})
