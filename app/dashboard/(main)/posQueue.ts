'use client'

/**
 * Offline / slow-network safety for POS orders.
 *
 * When the order cannot reach the server (no connection, time-out, 502-504), the order is kept on THIS device and sent
 * again automatically. Every order carries its own key (idempotencyKey), and the server returns the first order for a
 * repeated key, so an order can never be created twice even if the first attempt did reach the server.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, NetworkError, type Api } from './kit'

export interface QueuedOrder {
  key: string
  payload: Record<string, unknown>
  label: string
  createdAt: number
  error?: string
}

const storeKey = (slug: string) => `tt_pos_queue_${slug}`

function load(slug: string): QueuedOrder[] {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(slug)) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

function save(slug: string, list: QueuedOrder[]) {
  try {
    localStorage.setItem(storeKey(slug), JSON.stringify(list))
  } catch {
    /* storage blocked */
  }
}

export function isNetworkTrouble(e: unknown) {
  return (
    e instanceof NetworkError ||
    (e instanceof ApiError && [502, 503, 504].includes(e.status))
  )
}

export function usePosQueue(
  slug: string,
  api: Api,
  onSent: (orderNumber: number) => void,
) {
  const [list, setList] = useState<QueuedOrder[]>([])
  const running = useRef(false)
  const sentRef = useRef(onSent)
  sentRef.current = onSent

  useEffect(() => {
    setList(load(slug))
  }, [slug])

  const write = useCallback(
    (next: QueuedOrder[]) => {
      save(slug, next)
      setList(next)
    },
    [slug],
  )

  const enqueue = useCallback(
    (o: QueuedOrder) => {
      write([...load(slug), o])
    },
    [slug, write],
  )

  const discard = useCallback(
    (key: string) => {
      write(load(slug).filter((x) => x.key !== key))
    },
    [slug, write],
  )

  const flush = useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      for (const q of load(slug)) {
        if (q.error) continue
        try {
          const r = await api.post<{ orderNumber: number }>(
            'pos',
            'create',
            { ...q.payload, idempotencyKey: q.key },
            { timeoutMs: 20000 },
          )
          write(load(slug).filter((x) => x.key !== q.key))
          sentRef.current(r.orderNumber)
        } catch (e) {
          if (isNetworkTrouble(e)) break
          write(
            load(slug).map((x) =>
              x.key === q.key
                ? {
                    ...x,
                    error:
                      e instanceof Error
                        ? e.message
                        : 'The server refused this order',
                  }
                : x,
            ),
          )
        }
      }
    } finally {
      running.current = false
    }
  }, [slug, api, write])

  useEffect(() => {
    void flush()
    const t = window.setInterval(() => {
      if (!document.hidden) void flush()
    }, 15000)
    const wake = () => void flush()
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearInterval(t)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [flush])

  return { list, enqueue, discard, flush }
}
