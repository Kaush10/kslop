import { type RefObject, useEffectEvent, useLayoutEffect, useRef } from 'react'

/** The frame a key names outright, or undefined when the key is for something else. */
export function frameNamed(key: string, count: number): number | undefined {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (/^[1-9]$/.test(key) && Number(key) <= count) return Number(key) - 1
}

/** One picture per scrollport, both on the page and full screen. */
export function useStrip(strip: RefObject<HTMLElement | null>, at: number, onStep: (index: number) => void) {
  const width = useRef(0)
  const measure = () => strip.current!.getBoundingClientRect().width
  const show = (index: number, behavior: ScrollBehavior = 'instant') =>
    strip.current!.scrollTo({ left: index * measure(), behavior })

  // During reflow the scroll offset can still belong to the old width. Keep the last frame until it fits again.
  const frame = () => {
    const size = measure()
    return size && size === width.current ? Math.round(strip.current!.scrollLeft / size) : at
  }
  const resize = useEffectEvent(() => {
    const size = measure()
    if (size === width.current) return
    width.current = size
    if (size) show(at)
  })
  useLayoutEffect(() => {
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(strip.current!)
    return () => observer.disconnect()
  }, [strip])

  function jump(index: number) {
    show(index)
    onStep(index)
  }

  function onScroll() {
    const index = frame()
    if (index !== at) onStep(index)
  }
  return { frame, show, jump, onScroll }
}
