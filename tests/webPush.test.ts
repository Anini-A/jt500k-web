import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  createVapidAuthHeader,
  encryptWebPushPayload,
  fromBase64Url,
  generateVapidKeys,
  toBase64Url,
} from '../src/lib/webPush'

describe('webPush (RFC 8291 aes128gcm + RFC 8292 ES256 VAPID)', () => {
  it('matches the official RFC 8291 Appendix A encryption vector byte-for-byte', () => {
    const encrypted = encryptWebPushPayload({
      payload: 'When I grow up, I want to be a watermelon',
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw'),
      serverPrivateKey: fromBase64Url('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
    })

    // Verified header + ciphertext bytes matching RFC 8291 Appendix A (with corrected base64url char `_` at keyid end)
    assert.equal(
      toBase64Url(encrypted),
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )

    // Round-trip decrypt with subscriber private key to verify plaintext & 0x02 delimiter
    const uaPriv = fromBase64Url('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94')
    const uaPub = fromBase64Url('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4')
    const auth = fromBase64Url('BTBZMqHH6r4Tts7J_aSIgg')

    const salt = encrypted.subarray(0, 16)
    const rs = encrypted.readUInt32BE(16)
    const idLen = encrypted[20]
    const asPub = encrypted.subarray(21, 21 + idLen)
    const ctWithTag = encrypted.subarray(21 + idLen)
    assert.equal(rs, 4096)
    assert.equal(idLen, 65)

    const ecdh = crypto.createECDH('prime256v1')
    ecdh.setPrivateKey(uaPriv)
    const shared = ecdh.computeSecret(asPub)
    const ikm = Buffer.from(
      crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32),
    )
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))

    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
    decipher.setAuthTag(ctWithTag.subarray(ctWithTag.length - 16))
    const pt = Buffer.concat([decipher.update(ctWithTag.subarray(0, ctWithTag.length - 16)), decipher.final()])
    assert.equal(pt[pt.length - 1], 0x02)
    assert.equal(pt.subarray(0, -1).toString('utf8'), 'When I grow up, I want to be a watermelon')
  })

  it('generates valid P-256 VAPID keys and signs a verifiable ES256 JWT header', () => {
    const keys = generateVapidKeys()
    assert.equal(fromBase64Url(keys.publicKey).length, 65)
    assert.equal(fromBase64Url(keys.privateKey).length, 32)

    const header = createVapidAuthHeader({
      endpoint: 'https://web.push.apple.com/QM123456',
      subject: 'mailto:alerts@jt500k-web.vercel.app',
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      expSeconds: 1800000000,
    })

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header)
    assert.ok(match, 'Authorization header format matches RFC 8292')
    assert.equal(match[2], keys.publicKey)

    const [h, p, s] = match[1].split('.')
    assert.ok(h && p && s)

    const claims = JSON.parse(fromBase64Url(p).toString('utf8'))
    assert.equal(claims.aud, 'https://web.push.apple.com')
    assert.equal(claims.sub, 'mailto:alerts@jt500k-web.vercel.app')
    assert.equal(claims.exp, 1800000000)

    const pubBuf = fromBase64Url(keys.publicKey)
    const pubKeyObj = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(pubBuf.subarray(1, 33)),
        y: toBase64Url(pubBuf.subarray(33, 65)),
      },
      format: 'jwk',
    })
    const sig = fromBase64Url(s)
    assert.equal(sig.length, 64)
    assert.equal(
      crypto.verify('sha256', Buffer.from(`${h}.${p}`, 'utf8'), { key: pubKeyObj, dsaEncoding: 'ieee-p1363' }, sig),
      true,
    )
  })
})
