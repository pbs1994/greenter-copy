'use client'

import { useEffect } from 'react'
import { trackMeta } from '@/lib/meta-pixel'

interface MetaViewContentProps {
  productId: string
  name: string
  /** Prix en euros */
  value: number
}

export function MetaViewContent({ productId, name, value }: MetaViewContentProps) {
  useEffect(() => {
    trackMeta('ViewContent', {
      content_ids: [productId],
      content_type: 'product',
      content_name: name,
      value,
      currency: 'EUR',
    })
  }, [productId, name, value])

  return null
}
