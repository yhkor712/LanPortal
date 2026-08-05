import { describe, expect, it } from 'vitest'
import {
  conversationKey,
  groupMessagesByDay,
  MAX_MESSAGES_PER_THREAD,
  MAX_THREADS,
  trimThreadMessages,
  upsertThreadList,
  type ChatThread,
} from './chatHelpers'

describe('conversationKey', () => {
  it('uses peer user id', () => {
    expect(conversationKey('user-a')).toBe('user-a')
  })
  it('falls back when empty', () => {
    expect(conversationKey('')).toBe('unknown')
  })
})

describe('trimThreadMessages', () => {
  it('keeps newest when over cap', () => {
    const list = Array.from({ length: 10 }, (_, i) => ({ id: i }))
    const trimmed = trimThreadMessages(list, 4)
    expect(trimmed).toEqual([{ id: 6 }, { id: 7 }, { id: 8 }, { id: 9 }])
  })
  it('default cap is 500', () => {
    expect(MAX_MESSAGES_PER_THREAD).toBe(500)
    const list = Array.from({ length: 520 }, (_, i) => i)
    expect(trimThreadMessages(list).length).toBe(500)
    expect(trimThreadMessages(list)[0]).toBe(20)
  })
})

describe('upsertThreadList', () => {
  const base: ChatThread = {
    peerUserId: 'u1',
    peerName: 'Alice',
    updatedAt: 1,
    lastText: 'hi',
    unread: 0,
  }

  it('moves updated thread to front', () => {
    const threads = upsertThreadList(
      [
        base,
        { peerUserId: 'u2', peerName: 'Bob', updatedAt: 2, lastText: 'yo', unread: 0 },
      ],
      { peerUserId: 'u2', peerName: 'Bob', updatedAt: 9, lastText: 'later' },
    )
    expect(threads[0].peerUserId).toBe('u2')
    expect(threads[0].lastText).toBe('later')
    expect(threads.length).toBe(2)
  })

  it('bumps unread', () => {
    const threads = upsertThreadList([base], {
      peerUserId: 'u1',
      peerName: 'Alice',
      updatedAt: 3,
      lastText: 'x',
      bumpUnread: true,
    })
    expect(threads[0].unread).toBe(1)
  })

  it('caps thread list', () => {
    let threads: ChatThread[] = []
    for (let i = 0; i < MAX_THREADS + 5; i++) {
      threads = upsertThreadList(threads, {
        peerUserId: `u${i}`,
        peerName: `n${i}`,
        updatedAt: i,
        lastText: 't',
      })
    }
    expect(threads.length).toBe(MAX_THREADS)
    expect(threads[0].peerUserId).toBe(`u${MAX_THREADS + 4}`)
  })
})

describe('groupMessagesByDay', () => {
  it('groups consecutive same-day messages', () => {
    const day1 = new Date(2026, 7, 3, 10).getTime()
    const day1b = new Date(2026, 7, 3, 22).getTime()
    const day2 = new Date(2026, 7, 4, 1).getTime()
    const groups = groupMessagesByDay([{ ts: day1 }, { ts: day1b }, { ts: day2 }])
    expect(groups).toHaveLength(2)
    expect(groups[0].items).toHaveLength(2)
    expect(groups[1].items).toHaveLength(1)
  })
})
