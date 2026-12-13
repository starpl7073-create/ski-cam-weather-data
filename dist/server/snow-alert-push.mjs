const utf8 = new TextEncoder();

function decode(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function join(...parts) {
  const output = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

async function derive(secret, salt, info, bits) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits));
}

async function encrypt(payload, subscription) {
  const clientPublic = decode(subscription.keys.p256dh);
  const clientKey = await crypto.subtle.importKey('raw', clientPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, ephemeral.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyInfo = join(utf8.encode('WebPush: info\0'), clientPublic, serverPublic);
  const inputKey = await derive(secret, decode(subscription.keys.auth), keyInfo, 256);
  const contentKey = await derive(inputKey, salt, utf8.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await derive(inputKey, salt, utf8.encode('Content-Encoding: nonce\0'), 96);
  const key = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const plaintext = join(utf8.encode(JSON.stringify(payload)), Uint8Array.of(2));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext));
  return join(salt, Uint8Array.of(0, 0, 16, 0, serverPublic.length), serverPublic, ciphertext);
}

export async function sendSnowAlert(subscription, payload, env, send = fetch) {
  const audience = new URL(subscription.endpoint).origin;
  const publicKey = decode(env.SNOW_ALERT_PUBLIC_KEY);
  const privateKey = await crypto.subtle.importKey('jwk', {
    kty: 'EC',
    crv: 'P-256',
    x: encode(publicKey.slice(1, 33)),
    y: encode(publicKey.slice(33, 65)),
    d: env.SNOW_ALERT_PRIVATE_KEY
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const claims = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: env.SNOW_ALERT_CONTACT
  };
  const token = encode(utf8.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) +
    '.' + encode(utf8.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, utf8.encode(token));
  const response = await send(subscription.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'vapid t=' + token + '.' + encode(new Uint8Array(signature)) + ', k=' + env.SNOW_ALERT_PUBLIC_KEY,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600'
    },
    body: await encrypt(payload, subscription)
  });
  if (!response.ok) {
    const error = new Error('Push service rejected the snow alert');
    error.statusCode = response.status;
    throw error;
  }
}
