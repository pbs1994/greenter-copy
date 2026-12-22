'use client'

import { useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'
import { trackMeta } from '@/lib/meta-pixel'

interface CartItem {
  productId: string
  quantity: number
}

interface BuyButtonProps {
  productId?: string
  items?: CartItem[]
  className?: string
  /** Montant total en euros, pour le suivi publicitaire */
  value?: number
}

export function BuyButton({ productId, items, className, value }: BuyButtonProps) {
  const [loading, setLoading] = useState(false)

  const handleCheckout = async () => {
    // Construire le panier
    const cartItems = items || (productId ? [{ productId, quantity: 1 }] : [])
    
    if (cartItems.length === 0 || cartItems.some(item => !item.productId)) {
      alert('Erreur: Produit non sélectionné')
      return
    }
    
    setLoading(true)
    // Même identifiant côté navigateur et côté serveur → dédupliqué par Meta
    const metaEventId = `ic-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
    trackMeta('InitiateCheckout', {
      content_ids: cartItems.map((item) => item.productId),
      content_type: 'product',
      num_items: cartItems.reduce((sum, item) => sum + item.quantity, 0),
      ...(value !== undefined ? { value, currency: 'EUR' } : {}),
    }, metaEventId)

    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items: cartItems, metaEventId }),
      })
      const data = await response.json()
      
      if (data.url) {
        window.location.href = data.url
      } else {
        throw new Error(data.error || 'No checkout URL')
      }
    } catch (error) {
      console.error('Checkout error:', error)
      alert('Une erreur est survenue. Veuillez réessayer.')
      setLoading(false)
    }
  }

  return (
    <button 
      onClick={handleCheckout}
      disabled={loading}
      className={className || "group bg-green-700 hover:bg-green-800 disabled:bg-green-400 text-white font-semibold text-lg py-4 px-10 rounded-full inline-flex items-center justify-center gap-2.5 transition-all duration-300 shadow-lg shadow-green-700/20 hover:shadow-xl hover:shadow-green-700/25 disabled:shadow-none min-w-[180px]"}
    >
      {loading ? (
        <>
          <Loader2 className="w-5 h-5 animate-spin" />
          Redirection...
        </>
      ) : (
        <>
          Acheter maintenant
          <ArrowRight className="w-5 h-5 transition-transform group-hover:translate-x-1" />
        </>
      )}
    </button>
  )
}
