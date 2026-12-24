/**
 * @jest-environment node
 */
const mockSendMeta = jest.fn()
const mockEmail = jest.fn().mockResolvedValue({ data: { id: '1' }, error: null })
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: (fn: () => void) => fn() }))
jest.mock('@/lib/resend', () => ({ resend: { emails: { send: (...a: unknown[]) => mockEmail(...a) } } }))
jest.mock('@/lib/turnstile', () => ({ verifyTurnstile: async () => true }))
jest.mock('@/lib/referral', () => ({ REFERRAL_COOKIE: 'ref', resolveReferralCode: async () => null }))
jest.mock('@/lib/meta-capi', () => ({
  ...jest.requireActual('@/lib/meta-capi'),
  sendMetaEvent: (...a: unknown[]) => mockSendMeta(...a),
}))

import { NextRequest } from 'next/server'
import { POST } from './route'

const post = (body: object, categories: string[]) =>
  POST(
    new NextRequest('https://www.greenter.fr/api/contact', {
      method: 'POST',
      headers: {
        cookie: `cc_cookie=${encodeURIComponent(JSON.stringify({ categories }))}`,
        referer: 'https://www.greenter.fr/lp/pac?fbclid=x',
      },
      body: JSON.stringify({ name: 'Jean Test', phone: '06 12 34 56 78', service: 'Pompe à chaleur', metaEventId: 'lead-1700000000-abcdef', ...body }),
    })
  )

describe('POST /api/contact — Meta Lead', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sends the lead with the browser event id when marketing cookies are accepted', async () => {
    const res = await post({}, ['necessary', 'marketing'])
    expect((await res.json()).countLead).toBe(true)
    expect(mockSendMeta).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Lead', eventId: 'lead-1700000000-abcdef', sourceUrl: 'https://www.greenter.fr/lp/pac' })
    )
  })

  it('sends nothing to Meta without consent, but still emails the lead', async () => {
    expect((await post({}, ['necessary'])).status).toBe(200)
    expect(mockSendMeta).not.toHaveBeenCalled()
    expect(mockEmail).toHaveBeenCalledTimes(1)
  })

  it('emails probable spam without counting it as a lead', async () => {
    const res = await post({ phone: '123' }, ['necessary', 'marketing'])
    expect((await res.json()).countLead).toBe(false)
    expect(mockSendMeta).not.toHaveBeenCalled()
    expect(mockEmail).toHaveBeenCalledTimes(1)
  })
})
