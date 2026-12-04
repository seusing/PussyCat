import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react'
import { CrumpleToss, type Box } from '../../components/CrumpleToss'

/** 一张正在被扔掉的笔记卡片:source 是它的副本,box 是它原来在视口里的位置。 */
export type TrashThrow = { id: number; source: HTMLElement; box: Box }

const BIN_WIDTH = 56
const BIN_HEIGHT = 64
const BIN_MARGIN = 24
// 纸团落到桶口
const MOUTH_Y = 21
// 最后一个纸团落进去,桶晃完、盖子合上再淡出
const LINGER_MS = 450

const EASE = [0.32, 0.72, 0, 1] as const
const SETTLE = { duration: 0.3, ease: EASE } as const
// vocabulary 的 Blur:0.85s,在 blur(18px)、透明、1.18 倍和清晰原样之间补间(GSAP 默认的 power1.out)。
// 回收站倒着放,缓动也跟着倒过来
const BLUR_OUT = { duration: 0.85, ease: [0.11, 0, 0.5, 0] } as const
const LID = { duration: 0.4, ease: [0.34, 1.1, 0.64, 1] } as const
const WOBBLE = [0, -7, 5, -2, 0]

const binMotion = {
  initial: { opacity: 0, y: 12, scale: 0.9, filter: 'blur(0px)' },
  animate: { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', transition: SETTLE },
  exit: { opacity: 0, y: 0, scale: 1.18, filter: 'blur(18px)', transition: BLUR_OUT },
}

/** 量好卡片的位置,复制一份去扔:原件马上要从网格里拿掉。 */
export function prepareThrow(card: HTMLElement): Omit<TrashThrow, 'id'> {
  const rect = card.getBoundingClientRect()
  const source = card.cloneNode(true) as HTMLElement
  source.removeAttribute('data-testid')
  source.querySelectorAll('[data-testid]').forEach((node) => node.removeAttribute('data-testid'))
  source.classList.add('is-tossed')
  return { source, box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
}

const binStyle = (bin: Box) => ({ left: bin.left, top: bin.top, width: bin.width, height: bin.height })

/**
 * 回收站和扔进去的纸团。回收站贴在 anchor(灵感库内容区)的右下角,第一张卡片开始揉时淡入落定,
 * 每接住一个纸团晃一下;最后一个落进去之后倒放 Blur,模糊着淡出。
 * 桶口和盖子画在纸团后面,桶身画在前面,纸团是掉进桶里的。
 */
export function InspirationTrash({ throws, anchor, onCaught }: {
  throws: TrashThrow[]
  anchor: RefObject<HTMLElement>
  /** 这个纸团已经落进回收站 */
  onCaught: (id: number) => void
}) {
  const [bin, setBin] = useState<Box | null>(null)
  const [lingering, setLingering] = useState(false)
  const rotate = useMotionValue(0)
  const busy = throws.length > 0

  // 位置在第一张开始揉时定下来,淡出之前不再挪
  useLayoutEffect(() => {
    if (!busy || bin) return
    const area = anchor.current?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
    setBin({ left: area.right - BIN_MARGIN - BIN_WIDTH, top: area.bottom - BIN_MARGIN - BIN_HEIGHT, width: BIN_WIDTH, height: BIN_HEIGHT })
  }, [busy, bin, anchor])

  useEffect(() => {
    if (busy) {
      setLingering(true)
      return undefined
    }
    const timer = window.setTimeout(() => setLingering(false), LINGER_MS)
    return () => window.clearTimeout(timer)
  }, [busy])

  const shown = bin !== null && (busy || lingering)
  const mouth = bin && { x: bin.left + bin.width / 2, y: bin.top + MOUTH_Y }

  return createPortal(
    <div className="inspiration-trash-layer" data-testid="inspiration-trash-layer" aria-hidden="true">
      <AnimatePresence onExitComplete={() => setBin(null)}>
        {shown && (
          <motion.div key="back" className="inspiration-trash is-back" style={{ ...binStyle(bin), rotate }} {...binMotion}>
            <svg viewBox="0 0 56 64" width="56" height="64">
              <ellipse cx="28" cy="21" rx="19" ry="4.5" fill="#0b0d11" />
              <motion.g
                style={{ transformBox: 'view-box', transformOrigin: '50px 18.5px' }}
                initial={false}
                animate={{ rotate: busy ? 32 : 0 }}
                transition={LID}
              >
                <path d="M23 16v-1.5a1.5 1.5 0 0 1 1.5-1.5h7a1.5 1.5 0 0 1 1.5 1.5V16" fill="none" stroke="#4b5567" strokeWidth="1.5" />
                <rect x="6" y="16" width="44" height="5" rx="2.5" fill="#2b313d" stroke="#4b5567" strokeWidth="1.5" />
              </motion.g>
            </svg>
          </motion.div>
        )}
        {shown && (
          <motion.div key="front" className="inspiration-trash is-front" style={{ ...binStyle(bin), rotate }} {...binMotion}>
            <svg viewBox="0 0 56 64" width="56" height="64">
              <path d="M9 21h38l-3.2 36.4a3 3 0 0 1-3 2.6H15.2a3 3 0 0 1-3-2.6Z" fill="#252b36" stroke="#4b5567" strokeWidth="1.5" strokeLinejoin="round" />
              <path d="M21 29l.8 23M28 29v23M35 29l-.8 23" stroke="#3a4252" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </motion.div>
        )}
      </AnimatePresence>
      {mouth && throws.map((item) => (
        <CrumpleToss
          key={item.id}
          source={item.source}
          box={item.box}
          to={mouth}
          seed={`throw-${item.id}`}
          onGone={() => {
            onCaught(item.id)
            animate(rotate, WOBBLE, { duration: 0.45, ease: 'easeOut' })
          }}
        />
      ))}
    </div>,
    document.body,
  )
}
