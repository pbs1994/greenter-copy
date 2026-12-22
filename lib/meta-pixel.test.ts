type Pixel = typeof import('./meta-pixel')

describe('meta-pixel on the order success page', () => {
  let pixel: Pixel
  let sent: string[]
  const order = { eventId: 'GRT-ABCDEFGH', value: 3500, contentIds: ['p1'] }

  beforeEach(() => {
    jest.resetModules()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    pixel = require('./meta-pixel')
    sent = []
    delete window.fbq
    window.history.pushState({}, '', '/commande/succes?session_id=cs_live_secret')
    jest.spyOn(window, 'Image').mockImplementation(
      () => ({ set src(url: string) { sent.push(url) } }) as unknown as HTMLImageElement
    )
  })
  afterEach(() => jest.restoreAllMocks())

  it('waits for consent, then sends Purchase without the session id or fbevents.js', () => {
    pixel.trackMetaPurchase(order)
    expect(sent).toHaveLength(0)
    pixel.setMetaConsent(true)
    expect(sent).toHaveLength(1)
    const query = new URL(sent[0]).searchParams
    expect(query.get('ev')).toBe('Purchase')
    expect(query.get('eid')).toBe('GRT-ABCDEFGH')
    expect(query.get('cd[value]')).toBe('3500')
    expect(sent[0]).not.toContain('cs_live_secret')
    expect(window.fbq).toBeUndefined()
  })

  it('sends nothing after a refusal', () => {
    pixel.setMetaConsent(false)
    pixel.trackMetaPurchase(order)
    expect(sent).toHaveLength(0)
  })
})
