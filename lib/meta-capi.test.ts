/**
 * @jest-environment node
 */
import { createHash } from 'crypto'
import {
  buildUserData,
  contentIdsFromMetadata,
  fromStripeMetadata,
  hasMarketingConsent,
  sendMetaEvent,
  toStripeMetadata,
} from './meta-capi'

const sha = (v: string) => createHash('sha256').update(v).digest('hex')
const event = {
  name: 'Purchase' as const,
  eventId: 'GRT-ABCDEFGH',
  eventTime: 1_700_000_000,
  sourceUrl: 'https://www.greenter.fr/commande/succes',
  browser: { fbp: 'fb.1.1.1', ip: '1.2.3.4', userAgent: 'UA' },
  customData: { value: 3500, currency: 'EUR' },
}

describe('meta-capi', () => {
  const fetchMock = jest.fn()
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true })
    global.fetch = fetchMock
    process.env.META_CAPI_ACCESS_TOKEN = 'secret'
    delete process.env.META_TEST_EVENT_CODE
  })
  afterAll(() => {
    delete process.env.META_CAPI_ACCESS_TOKEN
  })

  it('reads the marketing consent from the cookie, raw or encoded', () => {
    const accepted = JSON.stringify({ categories: ['necessary', 'marketing'] })
    expect(hasMarketingConsent(accepted)).toBe(true)
    expect(hasMarketingConsent(encodeURIComponent(accepted))).toBe(true)
    expect(hasMarketingConsent(JSON.stringify({ categories: ['necessary'] }))).toBe(false)
    expect(hasMarketingConsent(undefined)).toBe(false)
    expect(hasMarketingConsent('%%%')).toBe(false)
  })

  it.each(['06 12 34 56 78', '+33 (0)6 12 34 56 78', '0033612345678', '+33612345678'])(
    'hashes %s with its country code',
    (phone) => expect(buildUserData({}, { phone }).ph).toEqual([sha('33612345678')])
  )

  it('normalizes and hashes customer data', () => {
    const data = buildUserData(event.browser, {
      email: ' Jean@Example.FR ',
      phone: '+33 6 12 34 56 78',
      name: 'Jean De La Tour',
      city: 'Ozoir-la-Ferrière',
      postalCode: '77330',
      country: 'FR',
    })
    expect(data.em).toEqual([sha('jean@example.fr')])
    expect(data.ph).toEqual([sha('33612345678')])
    expect(data.fn).toEqual([sha('jean')])
    expect(data.ln).toEqual([sha('de la tour')])
    expect(data.ct).toEqual([sha('ozoirlaferrière')])
    expect(data.country).toEqual([sha('fr')])
    expect(data.fbp).toBe('fb.1.1.1')
  })

  it('round-trips through Stripe metadata within the 500 character limit', () => {
    const metadata = toStripeMetadata({ fbp: 'p', fbc: 'x'.repeat(501), ip: '1.2.3.4', userAgent: 'u'.repeat(900) })
    expect(Object.values(metadata).every((v) => v.length <= 500)).toBe(true)
    expect(metadata.meta_fbc).toBeUndefined()
    expect(fromStripeMetadata(metadata)?.fbp).toBe('p')
    expect(fromStripeMetadata({ items: '[]' })).toBeNull()
  })

  it('extracts product ids', () => {
    expect(contentIdsFromMetadata('[{"productId":"a","quantity":1}]')).toEqual(['a'])
    expect(contentIdsFromMetadata('oops')).toEqual([])
    expect(contentIdsFromMetadata(undefined)).toEqual([])
  })

  it('sends nothing without a token', async () => {
    delete process.env.META_CAPI_ACCESS_TOKEN
    await sendMetaEvent(event)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts the event and keeps the token out of the URL', async () => {
    await sendMetaEvent(event)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/1160836866872660\/events$/)
    expect(init.headers.Authorization).toBe('Bearer secret')
    const body = JSON.parse(init.body)
    expect(body.test_event_code).toBeUndefined()
    expect(body.data[0]).toMatchObject({
      event_name: 'Purchase',
      event_id: 'GRT-ABCDEFGH',
      event_time: 1_700_000_000,
      action_source: 'website',
    })
  })

  it('never throws when Meta fails', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(new Error('timeout'))
    await expect(sendMetaEvent(event)).resolves.toBeUndefined()
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'bad' })
    await expect(sendMetaEvent(event)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledTimes(2)
    log.mockRestore()
  })
})
