'use client'

import { useEffect, useRef } from 'react'
import { trackMetaPurchase } from '@/lib/meta-pixel'

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void
    dataLayer?: unknown[]
  }
}

interface ConversionTrackerProps {
  sessionId: string
  orderNumber: string
  contentIds: string[]
  amount: number
  items: Array<{ name: string; price: number; quantity: number }>
}

export function ConversionTracker({ sessionId, orderNumber, contentIds, amount, items }: ConversionTrackerProps) {
  const metaSent = useRef(false)

  useEffect(() => {
    if (metaSent.current) return
    metaSent.current = true
    trackMetaPurchase({ eventId: orderNumber, value: amount, contentIds })
  }, [orderNumber, amount, contentIds])

  useEffect(() => {
    if (typeof window === 'undefined') return

    window.dataLayer = window.dataLayer || []
    window.dataLayer.push({
      event: 'purchase',
      transaction_id: sessionId,
      value: amount,
      currency: 'EUR',
      items: items.map((item) => ({
        item_name: item.name,
        price: item.price,
        quantity: item.quantity,
      })),
    })

    if (window.gtag) {
      window.gtag('event', 'conversion', {
        send_to: 'AW-17839863014/BTP5CNrp-ewbEObp2rpC',
        value: amount,
        currency: 'EUR',
        transaction_id: sessionId,
      })
    }
  }, [sessionId, amount, items])

  return null
}
