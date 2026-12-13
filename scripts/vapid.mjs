// Prints a new Web Push (VAPID) key pair as JSON {publicKey, privateKey} (base64url).
// Used once by the deploy workflow, piped straight into `wrangler secret put`; never logged.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const b64 = bytes => Buffer.from(bytes).toString('base64url');
process.stdout.write(JSON.stringify({ publicKey: b64(raw), privateKey: jwk.d }));
