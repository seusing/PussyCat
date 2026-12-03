import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { describeRunError, failureOf } from './run-error.mjs'
import { currentEntry } from './opencli-entry.mjs'

/** OpenCLI 给浏览器命令留的时间比宿主少,它先超时,回的是带说明的失败,而不是被宿主强杀。 */
const OPENCLI_TIMEOUT_HEADROOM_SEC = 30

/**
 * OpenCLI 浏览器命令的时间上限(OPENCLI_BROWSER_COMMAND_TIMEOUT,秒)跟着宿主给这条运行的时间走。
 * OpenCLI 默认 60 秒,只有带 --timeout 参数的命令才会放宽(dist/src/execution.js:342-344)。
 * 下载命令没有这个参数,不设的话长视频下到 60 秒就被截断。默认的 90 秒算下来正好还是 60 秒。
 */
export function opencliBrowserTimeoutSec(timeoutMs) {
  return Math.max(1, Math.round(timeoutMs / 1000) - OPENCLI_TIMEOUT_HEADROOM_SEC)
}

export class RunManagerError extends Error {
  constructor(statusCode, message) {
    super(message)
    this.name = 'RunManagerError'
    this.statusCode = statusCode
  }
}

function createLineCollector(onLine) {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  let flushed = false

  const drain = (flush) => {
    const parts = pending.split(/\r?\n/)
    pending = parts.pop() ?? ''
    for (const line of parts) onLine(line)
    if (flush && pending) {
      onLine(pending)
      pending = ''
    }
  }

  return {
    push(chunk) {
      if (flushed) return
      pending += decoder.write(chunk)
      drain(false)
    },
    flush() {
      if (flushed) return
      flushed = true
      pending += decoder.end()
      drain(true)
    },
  }
}

// 2.0 的失败信封出现在退出码 0 的 stdout 上时,按失败处理,不当成结果行。
class ReportedFailure extends Error {}

function normalizeJsonResult(text) {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!trimmed) return []
  let parsed = JSON.parse(trimmed)
  if (failureOf(parsed)) throw new ReportedFailure('OpenCLI reported a failure')
  // OpenCLI 2.0 把成功结果包成 {ok:true,data};1.8.8 直接输出数据。
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === true) parsed = parsed.data ?? []
  if (Array.isArray(parsed)) {
    return parsed.map((value) => (
      value && typeof value === 'object' && !Array.isArray(value) ? value : { value }
    ))
  }
  return [parsed && typeof parsed === 'object' ? parsed : { value: parsed }]
}

function errorDetail(stderr) {
  const detail = stderr.trim()
  return detail ? detail.slice(-8000) : undefined
}

function runError(record, { summary, detail, exitCode, timedOut }) {
  return describeRunError({ summary, detail, stderr: record.stderr, stdout: record.stdout, exitCode, timedOut })
}

export class RunManager {
  constructor({
    opencliEntry,
    emitEvent,
    nodePath = process.execPath,
    spawnImpl = spawn,
    cancelGraceMs = 2000,
    commandTimeoutMs = 90_000,
    // 登录体检有 65 个站点、全是浏览器命令,串行跑完要好几分钟,而单次进程
    // 启动只占 45ms —— 时间几乎全花在等浏览器往返上,不是本机算力,所以并发是有效的。
    // 前端用其中 3 个跑后台体检(见 App.tsx 的 LOGIN_CHECK_CONCURRENCY),
    // 另外 3 个留给用户在各标签页里手动发起的命令(appStore.ts 的 MANUAL_RUN_CONCURRENCY),
    // 保证手动命令不用排在体检后面。
    maxConcurrentRuns = 6,
    maxCapturedBytes = 8 * 1024 * 1024,
    maxSeenRunIds = 1000,
    // 每次起子进程时额外并进去的环境变量(例如「登录信息」里小红书账号所在地区,见 xhs-account.mjs)
    extraEnv = () => ({}),
    // 每条运行结束时调用(在把结束事件发给前端之前),拿到请求和结束事件
    onFinish = () => {},
    // OpenCLI 子进程的工作目录;不给就继承宿主的(接线值见 run-manager-options.mjs)
    cwd,
  }) {
    if (!opencliEntry) throw new Error('opencliEntry is required')
    if (typeof emitEvent !== 'function') throw new Error('emitEvent is required')
    this.opencliEntry = opencliEntry
    this.emitEvent = emitEvent
    this.nodePath = nodePath
    this.spawnImpl = spawnImpl
    this.cancelGraceMs = cancelGraceMs
    this.commandTimeoutMs = commandTimeoutMs
    this.maxConcurrentRuns = maxConcurrentRuns
    this.maxCapturedBytes = maxCapturedBytes
    this.maxSeenRunIds = maxSeenRunIds
    this.extraEnv = extraEnv
    this.onFinish = onFinish
    this.cwd = cwd
    this.active = new Map()
    this.seen = new Set()
  }

  start(request) {
    if (this.active.has(request.runId) || this.seen.has(request.runId)) {
      throw new RunManagerError(409, `Duplicate runId: ${request.runId}`)
    }
    if (this.active.size >= this.maxConcurrentRuns) {
      throw new RunManagerError(429, 'Maximum concurrent runs reached')
    }
    this.seen.add(request.runId)
    // 有界最近集:插入序驱逐最旧(Set 迭代序=插入序);在途 run 由 active.has 兜底,驱逐不影响其去重
    if (this.seen.size > this.maxSeenRunIds) {
      this.seen.delete(this.seen.values().next().value)
    }

    const record = {
      request,
      child: undefined,
      seq: 0,
      stdout: '',
      stderr: '',
      stdoutDecoder: new StringDecoder('utf8'),
      stderrDecoder: new StringDecoder('utf8'),
      captureFlushed: false,
      capturedBytes: 0,
      finished: false,
      cancelRequested: false,
      timedOut: false,
      outputLimitExceeded: false,
      forceTimer: undefined,
      timeoutTimer: undefined,
      timeoutMs: request.timeoutMs ?? this.commandTimeoutMs,
    }
    this.active.set(request.runId, record)

    let child
    try {
      // OpenCLI 仅在设了 CI 时跳过「有新版本」提示和后台 npm 检查。OpenCLI 随爪爪升级,
      // 提示里的 npm install -g 对爪爪用户是错的,还会红字混进空结果里让人以为命令失效。
      // 只改这一个子进程的环境,不动全局 process.env(Python 引擎等不受影响)。
      child = this.spawnImpl(
        this.nodePath,
        [currentEntry(this.opencliEntry), ...request.argv],
        {
          shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], cwd: this.cwd,
          env: {
            ...process.env,
            CI: '1',
            OPENCLI_BROWSER_COMMAND_TIMEOUT: String(opencliBrowserTimeoutSec(record.timeoutMs)),
            ...this.extraEnv(),
          },
        },
      )
      record.child = child
    } catch (error) {
      this.#finish(record, {
        runId: request.runId,
        at: Date.now(),
        outcome: 'error',
        error: runError(record, {
          summary: 'Failed to start OpenCLI',
          detail: error instanceof Error ? error.message : String(error),
        }),
      })
      return { runId: request.runId }
    }

    const stdoutLines = createLineCollector((text) => this.#output(record, 'stdout', text))
    const stderrLines = createLineCollector((text) => this.#output(record, 'stderr', text))
    child.stdout?.on('data', (chunk) => {
      if (this.#capture(record, 'stdout', chunk)) stdoutLines.push(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      if (this.#capture(record, 'stderr', chunk)) stderrLines.push(chunk)
    })

    child.once('error', (error) => {
      stdoutLines.flush()
      stderrLines.flush()
      this.#flushCapture(record)
      this.#finish(record, {
        runId: request.runId,
        at: Date.now(),
        outcome: 'error',
        error: runError(record, { summary: 'OpenCLI process error', detail: error.message }),
      })
    })
    child.once('close', (exitCode, signal) => {
      stdoutLines.flush()
      stderrLines.flush()
      this.#flushCapture(record)
      this.#onClose(record, exitCode, signal)
    })

    record.timeoutTimer = setTimeout(() => {
      if (record.finished) return
      record.timedOut = true
      this.#terminate(record)
    }, record.timeoutMs)
    record.timeoutTimer.unref?.()

    return { runId: request.runId }
  }

  cancel(runId) {
    const record = this.active.get(runId)
    if (!record || record.finished || record.cancelRequested) return
    record.cancelRequested = true
    this.#terminate(record)
  }

  close() {
    for (const record of this.active.values()) {
      record.cancelRequested = true
      this.#terminate(record)
    }
  }

  #capture(record, stream, chunk) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    record.capturedBytes += buffer.length
    if (record.capturedBytes > this.maxCapturedBytes) {
      if (!record.outputLimitExceeded) {
        record.outputLimitExceeded = true
        this.#terminate(record)
      }
      return false
    }
    if (stream === 'stdout') record.stdout += record.stdoutDecoder.write(buffer)
    else record.stderr += record.stderrDecoder.write(buffer)
    return true
  }

  #flushCapture(record) {
    if (record.captureFlushed) return
    record.captureFlushed = true
    record.stdout += record.stdoutDecoder.end()
    record.stderr += record.stderrDecoder.end()
  }

  #output(record, stream, text) {
    if (record.finished) return
    this.emitEvent('output', {
      runId: record.request.runId,
      seq: record.seq,
      at: Date.now(),
      stream,
      text,
    })
    record.seq += 1
  }

  #terminate(record) {
    if (!record.child || record.finished) return
    try {
      record.child.kill('SIGTERM')
    } catch (error) {
      this.#finish(record, {
        runId: record.request.runId,
        at: Date.now(),
        outcome: 'error',
        error: runError(record, {
          summary: 'Failed to terminate OpenCLI',
          detail: error instanceof Error ? error.message : String(error),
        }),
      })
      return
    }
    if (record.forceTimer) return
    record.forceTimer = setTimeout(() => {
      if (record.finished) return
      try {
        record.child.kill('SIGKILL')
      } catch (error) {
        this.#finish(record, {
          runId: record.request.runId,
          at: Date.now(),
          outcome: 'error',
          error: runError(record, {
            summary: 'Failed to force terminate OpenCLI',
            detail: error instanceof Error ? error.message : String(error),
          }),
        })
      }
    }, this.cancelGraceMs)
    record.forceTimer.unref?.()
  }

  #onClose(record, exitCode, signal) {
    if (record.finished) return
    const base = {
      runId: record.request.runId,
      at: Date.now(),
      ...(typeof exitCode === 'number' ? { exitCode } : {}),
    }

    if (record.outputLimitExceeded) {
      this.#finish(record, {
        ...base,
        outcome: 'error',
        error: runError(record, { summary: 'OpenCLI output exceeded the capture limit' }),
      })
      return
    }
    if (record.timedOut) {
      this.#finish(record, {
        ...base,
        outcome: 'error',
        error: runError(record, {
          summary: `OpenCLI timed out after ${record.timeoutMs}ms`,
          detail: errorDetail(record.stderr),
          timedOut: true,
        }),
      })
      return
    }
    if (signal && record.cancelRequested) {
      this.#finish(record, { ...base, outcome: 'cancelled' })
      return
    }
    if (signal) {
      this.#finish(record, {
        ...base,
        outcome: 'error',
        error: runError(record, { summary: `OpenCLI terminated by ${signal}`, detail: errorDetail(record.stderr) }),
      })
      return
    }
    if (exitCode !== 0) {
      this.#finish(record, {
        ...base,
        outcome: 'error',
        error: runError(record, {
          summary: `OpenCLI exited with code ${exitCode}`,
          detail: errorDetail(record.stderr),
          exitCode,
        }),
      })
      return
    }

    try {
      this.#finish(record, { ...base, outcome: 'success', result: normalizeJsonResult(record.stdout) })
    } catch (error) {
      this.#finish(record, {
        ...base,
        outcome: 'error',
        error: runError(record, {
          summary: error instanceof ReportedFailure ? error.message : 'OpenCLI returned invalid JSON',
          detail: error instanceof ReportedFailure ? undefined : error instanceof Error ? error.message : String(error),
        }),
      })
    }
  }

  #finish(record, event) {
    if (record.finished) return
    record.finished = true
    clearTimeout(record.forceTimer)
    clearTimeout(record.timeoutTimer)
    this.active.delete(record.request.runId)
    // 失败原因写进 stderr,桌面端把它记进应用日志:一时的失败过后也查得到原因
    if (event.outcome === 'error') {
      console.warn(`[opencli-host] ${record.request.commandKey} 失败：${event.error?.summary}\n${String(event.error?.detail ?? '').slice(0, 1000)}`)
    }
    try {
      this.onFinish(record.request, event)
    } catch (error) {
      console.warn(`[opencli-host] onFinish failed for ${record.request.runId}: ${error instanceof Error ? error.message : error}`)
    }
    this.emitEvent('done', event)
  }
}
