// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { distance } from '../src/nav'

vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })))

describe('arrow keys', () => {
  const box = (left: number, top: number, width = 100, height = 50) => ({ left, top, right: left + width, bottom: top + height })

  it('prefer the control straight ahead to a nearer one off to the side', () => {
    const from = box(0, 0)
    expect(distance(from, box(0, 90), 'ArrowDown')!).toBeLessThan(distance(from, box(140, 60), 'ArrowDown')!)
  })

  it('never go backwards, and stay in their row when moving sideways', () => {
    expect(distance(box(200, 0), box(0, 0), 'ArrowRight')).toBeNull()
    expect(distance(box(0, 0), box(200, 80), 'ArrowRight')).toBeNull()
    expect(distance(box(0, 0), box(200, 20), 'ArrowRight')).toBe(100)
  })
})
