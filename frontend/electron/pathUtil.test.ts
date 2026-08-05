import { describe, expect, it } from 'vitest'
import {
  formatTransferPercent,
  normalizeRelativeParts,
  sanitizeSegment,
  shouldReconnectForConfig,
} from './pathUtil'

describe('sanitizeSegment', () => {
  it('strips reserved characters', () => {
    expect(sanitizeSegment('a<b>c:d|e?.txt')).toBe('a_b_c_d_e_.txt')
  })
  it('rejects dot-only names', () => {
    expect(sanitizeSegment('..')).toBe('_')
    expect(sanitizeSegment('.')).toBe('_')
  })
})

describe('normalizeRelativeParts', () => {
  it('drops path traversal', () => {
    expect(normalizeRelativeParts('../secret/../x.txt')).toEqual(['secret', 'x.txt'])
    expect(normalizeRelativeParts('a/../../b/c.txt')).toEqual(['a', 'b', 'c.txt'])
  })
  it('handles empty', () => {
    expect(normalizeRelativeParts('')).toEqual(['file'])
  })
})

describe('formatTransferPercent', () => {
  it('clamps', () => {
    expect(formatTransferPercent(50, 100)).toBe(50)
    expect(formatTransferPercent(120, 100)).toBe(100)
    expect(formatTransferPercent(1, 0)).toBe(0)
  })
})

describe('shouldReconnectForConfig', () => {
  it('ignores ui-only changes', () => {
    expect(
      shouldReconnectForConfig(
        { uiOpacity: 0.9, roomPin: 'a' },
        { uiOpacity: 0.5, roomPin: 'a' },
      ),
    ).toBe(false)
  })
  it('reconnects on identity change', () => {
    expect(
      shouldReconnectForConfig({ userPin: '1', roomPin: 'a' }, { userPin: '2', roomPin: 'a' }),
    ).toBe(true)
  })
})
