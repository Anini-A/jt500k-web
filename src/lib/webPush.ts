// Zero-dependency Web Push (RFC 8291 aes128gcm + RFC 8292 ES256 VAPID)
// powered solely by Node's built-in node:crypto and fetch.
import crypto from 'node:crypto'

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export interface PushSubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
}

export interface WebPushMessage {
  title: string
  body: string
  url?: string
  tag?: string
}

export function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function fromBase64Url(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  return Buffer.from(normalized + '='.repeat(padLen), 'base64')
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  let priv = ecdh.getPrivateKey()
  if (priv.length < 32) {
    const padded = Buffer.alloc(32)
    priv.copy(padded, 32 - priv.length)
    priv = padded
  }
  return {
    publicKey: toBase64Url(ecdh.getPublicKey()),
    privateKey: toBase64Url(priv),
  }
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim()
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim()
  const subject = (process.env.VAPID_SUBJECT || 'mailto:alerts@jt500k-web.vercel.app').trim()
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject }
}

/**
 * RFC 8292 VAPID Authorization header (`vapid t=<ES256 JWT>, k=<base64url raw pubkey>`).
 */
export function createVapidAuthHeader(opts: {
  endpoint: string
  subject: string
  publicKey: string
  privateKey: string
  expSeconds?: number
}): string {
  const origin = new URL(opts.endpoint).origin
  const exp = opts.expSeconds ?? Math.floor(Date.now() / 1000) + 12 * 3600

  const pubBuf = fromBase64Url(opts.publicKey)
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY must be an uncompressed 65-byte P-256 point')
  }

  const privateKeyObj = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(pubBuf.subarray(1, 33)),
      y: toBase64Url(pubBuf.subarray(33, 65)),
      d: opts.privateKey,
    },
    format: 'jwk',
  })

  const headerB64 = toBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'))
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify({ aud: origin, exp, sub: opts.subject }), 'utf8'))
  const signingInput = `${headerB64}.${payloadB64}`

  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKeyObj,
    dsaEncoding: 'ieee-p1363',
  })

  return `vapid t=${signingInput}.${toBase64Url(sig)}, k=${opts.publicKey}`
}

/**
 * RFC 8291 Web Push payload encryption (`aes128gcm` content coding).
 * Optional `salt` and `serverPrivateKey` allow deterministic RFC test-vector verification.
 */
export function encryptWebPushPayload(opts: {
  payload: string | Buffer
  p256dh: string
  auth: string
  salt?: Buffer
  serverPrivateKey?: Buffer
}): Buffer {
  const plaintext = Buffer.isBuffer(opts.payload) ? opts.payload : Buffer.from(opts.payload, 'utf8')
  const uaPub = fromBase64Url(opts.p256dh)
  const authSecret = fromBase64Url(opts.auth)

  if (uaPub.length !== 65 || uaPub[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh public key')
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscription auth secret')
  }

  const ecdh = crypto.createECDH('prime256v1')
  if (opts.serverPrivateKey) {
    ecdh.setPrivateKey(opts.serverPrivateKey)
  } else {
    ecdh.generateKeys()
  }
  const asPub = ecdh.getPublicKey()
  const sharedSecret = ecdh.computeSecret(uaPub)
  const salt = opts.salt ?? crypto.randomBytes(16)

  // RFC 8291 Section 3.3 & 3.4 HKDF key derivation
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPub, asPub])
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32))

  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16),
  )
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12),
  )

  // RFC 8188 single final record with delimiter 0x02
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])])
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce)
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()])

  // Header: salt (16) || rs (4, uint32BE = 4096) || idlen (1 = 65) || keyid (asPub, 65)
  const rsBuf = Buffer.alloc(4)
  rsBuf.writeUInt32BE(4096, 0)
  return Buffer.concat([salt, rsBuf, Buffer.from([asPub.length]), asPub, ciphertext])
}

export async function sendWebPush(
  sub: PushSubscriptionInput,
  message: WebPushMessage,
  vapid?: VapidConfig,
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const cfg = vapid ?? getVapidConfig()
  if (!cfg) {
    throw new Error('VAPID keys are not configured')
  }
  const encrypted = encryptWebPushPayload({
    payload: JSON.stringify(message),
    p256dh: sub.p256dh,
    auth: sub.auth,
  })
  const authHeader = createVapidAuthHeader({
    endpoint: sub.endpoint,
    subject: cfg.subject,
    publicKey: cfg.publicKey,
    privateKey: cfg.privateKey,
  })

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Urgency: 'high',
    },
    body: new Uint8Array(encrypted),
  })

  return {
    ok: res.ok,
    status: res.status,
    gone: res.status === 404 || res.status === 410,
  }
}
