/**
 * @jest-environment node
 */
const mockSession = {
  id: 'cs_test_00abcdefgh',
  created: 1_700_000_000,
  payment_status: 'paid',
  amount_total: 350000,
  metadata: {} as Record<string, string>,
  customer_details: { email: 'jean@example.fr', name: 'Jean Test', phone: '+33612345678', address: { city: 'Paris' } },
  line_items: { data: [] },
}
jest.mock('stripe', () => function () {
  return {
    webhooks: {
      constructEvent: () => ({ id: 'evt_1', type: 'checkout.session.completed', created: 1_700_000_100, data: { object: mockSession } }),
    },
    checkout: { sessions: { retrieve: async () => mockSession } },
  }
})
jest.mock('@supabase/supabase-js', () => {
  const chain: Record<string, unknown> = {}
  for (const m of ['insert', 'upsert', 'select', 'eq', 'delete']) chain[m] = () => chain
  chain.single = chain.maybeSingle = async () => ({ data: { id: '1', order_number: 'GRT-ABCDEFGH' }, error: null })
  return { createClient: () => ({ from: () => chain }) }
})
jest.mock('@/lib/send-order-emails', () => ({ sendOrderEmails: jest.fn() }))
jest.mock('@/lib/generate-invoice-pdf', () => ({ generateInvoicePdf: async () => ({ bytes: new Uint8Array() }) }))
jest.mock('@/lib/resend', () => ({ resend: {} }))

import { NextRequest } from 'next/server'
import { sendOrderEmails } from '@/lib/send-order-emails'
import { POST } from './route'

const call = () =>
  POST(new NextRequest('http://localhost/api/webhook/stripe', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' }))

describe('Stripe webhook → Meta Purchase', () => {
  const fetchMock = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockReset().mockResolvedValue({ ok: true })
    global.fetch = fetchMock
    process.env.META_CAPI_ACCESS_TOKEN = 'secret'
    mockSession.metadata = { items: '[{"productId":"p1","quantity":1}]', meta_consent: '1', meta_ua: 'UA' }
  })

  it('sends Purchase in euros with the order number as event id', async () => {
    expect((await call()).status).toBe(200)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data[0]
    expect(sent).toMatchObject({ event_name: 'Purchase', event_id: 'GRT-ABCDEFGH', event_time: 1_700_000_100 })
    expect(sent.custom_data).toMatchObject({ value: 3500, currency: 'EUR', content_ids: ['p1'] })
  })

  it('sends nothing without consent', async () => {
    delete mockSession.metadata.meta_consent
    expect((await call()).status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('still completes the order when Meta is down', async () => {
    fetchMock.mockRejectedValue(new Error('down'))
    expect((await call()).status).toBe(200)
    expect(sendOrderEmails).toHaveBeenCalledTimes(1)
  })
})
