/**
 * @jest-environment node
 */
// Contrat annuel réel : plusieurs équipements par service + un forfait unique.
const line = (name: string, unit_amount: number, quantity: number) => ({ quantity, price: { unit_amount, product: { name } } })
const mockSub = {
  id: 'sub_1',
  customer: 'cus_1',
  metadata: {
    type: 'maintenance',
    service_ids: 'pac,pac,pac,pac,gaz,gaz,ballon,ballon,ballon',
    option_ids: '',
    flat_fee_option_ids: 'urgence',
    billing_period: 'yearly',
    total_monthly: '14875',
    total_after_discounts: '153750',
  },
  items: {
    data: [
      line('Entretien Pompe à chaleur', 21250, 4),
      line('Entretien Chaudière à gaz', 12750, 2),
      line('Entretien Ballon thermodynamique', 12750, 3),
    ],
  },
}
const mockSend = jest.fn().mockResolvedValue({ error: null })
const mockInsertItems = jest.fn().mockResolvedValue({ error: null })
jest.mock('stripe', () => function () {
  return {
    webhooks: { constructEvent: () => ({ id: 'evt', type: 'customer.subscription.created', data: { object: mockSub } }) },
    customers: { retrieve: async () => ({ email: 'a@b.fr', name: 'Jean', phone: null }) },
    subscriptions: { retrieve: async () => mockSub },
  }
})
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const one = async () => ({ data: { id: '1', email: 'a@b.fr', name: 'Jean' }, error: null })
      const ret = () => ({ select: () => ({ single: one, maybeSingle: one }) })
      if (table === 'maintenance_subscription_items') return { insert: mockInsertItems }
      if (table === 'maintenance_options')
        return { select: () => ({ in: async () => ({ data: [{ name: 'Intervention urgence', price_monthly: 5000 }] }) }) }
      return { insert: ret, upsert: ret }
    },
  }),
}))
jest.mock('@/lib/resend', () => ({ resend: { emails: { send: (...a: unknown[]) => mockSend(...a) } } }))
jest.mock('@/lib/send-order-emails', () => ({ sendOrderEmails: jest.fn() }))

import { NextRequest } from 'next/server'
import { POST } from './route'

it('yearly contract: right ids, quantities and amounts in the database and both emails', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  const res = await POST(
    new NextRequest('http://localhost/x', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' })
  )
  expect(res.status).toBe(200)
  expect(mockInsertItems.mock.calls[0][0]).toMatchObject([
    { maintenance_service_id: 'pac', name: 'Entretien Pompe à chaleur × 4', unit_price: 21250 },
    { maintenance_service_id: 'gaz', name: 'Entretien Chaudière à gaz × 2' },
    { maintenance_service_id: 'ballon', name: 'Entretien Ballon thermodynamique × 3' },
  ])
  expect(mockSend).toHaveBeenCalledTimes(2)
  for (const [mail] of mockSend.mock.calls) {
    const html = mail.html.replace(/[\u202f\u00a0]/g, ' ')
    expect(html).toContain('850,00 €/an') // 4 × 212,50
    expect(html).toContain('1 487,50 €/an')
    expect(html).toContain('50,00 € (paiement unique)')
    expect(html).not.toContain('€/mois')
    expect(html).not.toContain('17 850') // ancien bug : annuel × 12
  }
})
