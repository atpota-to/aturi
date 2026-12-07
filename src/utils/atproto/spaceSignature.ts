/**
 * The cryptography a space credential needs, in WebCrypto and nothing else.
 *
 * The beta replaced the alpha's DPoP-bound credentials with two primitives,
 * both built on RFC 9421 HTTP message signatures, and this module is the
 * browser half of each:
 *
 * **Credential binding.** A space credential names a P-256 `did:key` in its
 * `cnf.kid`, and every request presenting it carries a signature by that key
 * over exactly two things: the `Authorization` header holding the credential,
 * and an `Atproto-Space-Audience` header naming the DID the request is for
 * (the repo's account for repo methods, the authority for space-host methods).
 * The signature covers no URL, method or time, so one signature per
 * (credential, audience) pair is reused for the credential's life, the way the
 * reference client does it.
 *
 * **Response MACs.** A host answering a credential-bearing read of a record or
 * commit refuses unless the request asks for a MAC, and keys that MAC with a
 * secret only the two ends can derive: an ephemeral P-256 key here, the
 * author's published `#atproto_kem` key there, through the HPKE key schedule
 * (DHKEM(P-256, HKDF-SHA256), export-only). A MAC rather than a signature so a
 * leaked response proves nothing to a third party.
 *
 * Asking for a MAC is mandatory; checking it is this app's choice, and it does
 * check whenever the author's KEM key resolves. Not every account has one
 * published yet — hosts are still rolling them out to PLC — and the host can
 * answer without it, so an unresolvable key downgrades the response to
 * "unverified" rather than failing the read.
 *
 * Keys are generated non-extractable, as the alpha's DPoP keys were: script on
 * this origin can sign while the page lives and can never walk off with a key.
 *
 * Every byte format here is pinned to the reference implementation
 * (`@atproto/space` http-signature.ts, kem.ts, mac.ts). The structured-field
 * serializations are written out as literals rather than produced by a general
 * RFC 8941 serializer because only these few shapes are ever built, and a
 * dependency for them would cost more than it saves.
 */

const textEncoder = new TextEncoder();

/* -------------------------------------------------------------------------- *
 * Bytes
 * -------------------------------------------------------------------------- */

export function base64UrlEncode(bytes: ArrayBuffer | Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Standard alphabet, padded: what RFC 8941 byte sequences carry. */
export function base64Encode(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

/** Either alphabet, padded or not. Null for anything that isn't base64. */
export function base64Decode(input: string): Uint8Array | null {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (/[^A-Za-z0-9+/]/.test(normalized)) return null;
  let binary: string;
  try {
    binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** A copy backed by a plain ArrayBuffer, which is what WebCrypto's types want. */
function buf(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  const bytes = base64Decode(parts[1]);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- *
 * P-256 did:key
 * -------------------------------------------------------------------------- */

// BigInt literals (`1n`) need an ES2020 target and the app compiles for an
// older one, so the few constants the curve math uses are built once here.
const B0 = BigInt(0);
const B1 = BigInt(1);
const B3 = BigInt(3);
const B4 = BigInt(4);
const B8 = BigInt(8);
const B58 = BigInt(58);
const B255 = BigInt(255);

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Encode(bytes: Uint8Array): string {
  let n = B0;
  for (const b of bytes) n = (n << B8) | BigInt(b);
  let out = '';
  while (n > B0) {
    out = BASE58_ALPHABET[Number(n % B58)] + out;
    n /= B58;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

function base58Decode(input: string): Uint8Array | null {
  let n = B0;
  for (const ch of input) {
    const digit = BASE58_ALPHABET.indexOf(ch);
    if (digit < 0) return null;
    n = n * B58 + BigInt(digit);
  }
  const bytes: number[] = [];
  while (n > B0) {
    bytes.unshift(Number(n & B255));
    n >>= B8;
  }
  for (const ch of input) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return new Uint8Array(bytes);
}

/** The multicodec varint for `p256-pub` (0x1200). */
const P256_MULTICODEC = new Uint8Array([0x80, 0x24]);

// The curve's field prime and `b`, for decompressing a point. `a` is -3.
const P256_P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const P256_B = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = B1;
  let b = base % mod;
  let e = exp;
  while (e > B0) {
    if (e & B1) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= B1;
  }
  return result;
}

function bigintToBytes(n: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let v = n;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & B255);
    v >>= B8;
  }
  return out;
}

function bytesToBigint(bytes: Uint8Array): bigint {
  let n = B0;
  for (const b of bytes) n = (n << B8) | BigInt(b);
  return n;
}

function compressPoint(uncompressed: Uint8Array): Uint8Array {
  const x = uncompressed.slice(1, 33);
  const yOdd = (uncompressed[64] & 1) === 1;
  return concat(new Uint8Array([yOdd ? 0x03 : 0x02]), x);
}

/**
 * `0x04 || x || y` from a compressed point. P-256's prime is 3 mod 4, so the
 * square root is a single exponentiation.
 */
function decompressPoint(compressed: Uint8Array): Uint8Array | null {
  if (compressed.length !== 33 || (compressed[0] !== 0x02 && compressed[0] !== 0x03)) return null;
  const x = bytesToBigint(compressed.slice(1));
  if (x >= P256_P) return null;
  const rhs = (((x * x) % P256_P) * x - B3 * x + P256_B) % P256_P;
  const alpha = (rhs + P256_P) % P256_P;
  let y = modPow(alpha, (P256_P + B1) / B4, P256_P);
  if ((y * y) % P256_P !== alpha) return null;
  if ((y & B1) !== BigInt(compressed[0] & 1)) y = P256_P - y;
  return concat(new Uint8Array([0x04]), bigintToBytes(x, 32), bigintToBytes(y, 32));
}

/** `did:key:z…` for an uncompressed P-256 public key. */
export function p256DidKey(uncompressed: Uint8Array): string {
  return `did:key:z${base58Encode(concat(P256_MULTICODEC, compressPoint(uncompressed)))}`;
}

/**
 * The uncompressed public key a P-256 multikey names, from either a `did:key:`
 * string or a bare `publicKeyMultibase` value. Null for any other key type,
 * which is the right answer for a KEM key: the protocol only defines P-256.
 */
export function p256KeyFromMultikey(value: string): Uint8Array | null {
  const multibase = value.startsWith('did:key:') ? value.slice('did:key:'.length) : value;
  if (!multibase.startsWith('z')) return null;
  const bytes = base58Decode(multibase.slice(1));
  if (!bytes || bytes.length !== 35) return null;
  if (bytes[0] !== P256_MULTICODEC[0] || bytes[1] !== P256_MULTICODEC[1]) return null;
  return decompressPoint(bytes.slice(2));
}

/* -------------------------------------------------------------------------- *
 * Credential keys and request signatures
 * -------------------------------------------------------------------------- */

export type SpaceCredentialKey = {
  readonly privateKey: CryptoKey;
  /** The `did:key` a credential's `cnf.kid` must name. */
  readonly did: string;
};

/**
 * A fresh, non-extractable signing key. One per credential: the key is what a
 * credential is bound to, so reusing one would link credentials together.
 */
export async function generateSpaceCredentialKey(): Promise<SpaceCredentialKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { privateKey: pair.privateKey, did: p256DidKey(raw) };
}

/** The scheme a credential is presented under. */
export const SPACE_CREDENTIAL_SCHEME = 'Atproto-Space-Credential';

const CREDENTIAL_SIGNATURE_PARAMS =
  '("authorization" "atproto-space-audience");tag="atproto-space-credential"';

/**
 * The four headers that present a credential to one audience.
 *
 * WebCrypto's ECDSA output is already the 64-byte `r || s` form the host's
 * verifier expects, and the host accepts either `s`, so no low-S normalization
 * is needed.
 */
export async function createSpaceCredentialHeaders(opts: {
  token: string;
  audience: string;
  key: SpaceCredentialKey;
}): Promise<Record<string, string>> {
  const authorization = `${SPACE_CREDENTIAL_SCHEME} ${opts.token}`;
  const base = [
    `"authorization": ${authorization}`,
    `"atproto-space-audience": ${opts.audience}`,
    `"@signature-params": ${CREDENTIAL_SIGNATURE_PARAMS}`,
  ].join('\n');
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    opts.key.privateKey,
    textEncoder.encode(base),
  );
  return {
    authorization,
    'atproto-space-audience': opts.audience,
    'signature-input': `sig=${CREDENTIAL_SIGNATURE_PARAMS}`,
    signature: `sig=:${base64Encode(signature)}:`,
  };
}

/* -------------------------------------------------------------------------- *
 * Response MACs
 * -------------------------------------------------------------------------- */

/** The two kinds of response a host MACs, named by the header each covers. */
export type SpaceMacProfile = 'atproto-space-record' | 'atproto-space-commit';

export type SpaceMacRequest = {
  profile: SpaceMacProfile;
  /** The `Accept-Signature` header value to send. */
  header: string;
  /** The serialized signature parameters the host will sign under. */
  signatureParams: string;
  /** Null when the author's KEM key didn't resolve: the response is unverifiable. */
  sharedSecret: Uint8Array | null;
};

const HPKE_VERSION = textEncoder.encode('HPKE-v1');
const KEM_ID = concat(textEncoder.encode('KEM'), new Uint8Array([0x00, 0x10]));
const SUITE_ID = concat(
  textEncoder.encode('HPKE'),
  new Uint8Array([0x00, 0x10, 0x00, 0x01, 0xff, 0xff]),
);
const HPKE_INFO = textEncoder.encode('atproto-mac');
const EMPTY = new Uint8Array(0);

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  // WebCrypto refuses a zero-length HMAC key. HMAC pads a short key with zeros
  // to the block size, so an empty key and a block of zeros are the same key,
  // and HKDF's empty salt is exactly that case.
  const effective = key.length === 0 ? new Uint8Array(32) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    buf(effective),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, buf(data)));
}

function labeledExtract(id: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) {
  return hmacSha256(salt, concat(HPKE_VERSION, id, textEncoder.encode(label), ikm));
}

/** HKDF-Expand for one block, which is all a 32-byte output ever needs. */
async function labeledExpand(id: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array) {
  const labeledInfo = concat(
    new Uint8Array([0x00, 0x20]),
    HPKE_VERSION,
    id,
    textEncoder.encode(label),
    info,
  );
  return hmacSha256(prk, concat(labeledInfo, new Uint8Array([0x01])));
}

/**
 * HPKE SetupBaseS followed by an export with an empty context: the reference
 * `deriveSharedSecret`, step for step.
 */
async function deriveSharedSecret(dh: Uint8Array, enc: Uint8Array, authorKey: Uint8Array) {
  const eaePrk = await labeledExtract(KEM_ID, EMPTY, 'eae_prk', dh);
  const kemSecret = await labeledExpand(KEM_ID, eaePrk, 'shared_secret', concat(enc, authorKey));
  const pskIdHash = await labeledExtract(SUITE_ID, EMPTY, 'psk_id_hash', EMPTY);
  const infoHash = await labeledExtract(SUITE_ID, EMPTY, 'info_hash', HPKE_INFO);
  const context = concat(new Uint8Array([0x00]), pskIdHash, infoHash);
  const secret = await labeledExtract(SUITE_ID, kemSecret, 'secret', EMPTY);
  const exporterSecret = await labeledExpand(SUITE_ID, secret, 'exp', context);
  return labeledExpand(SUITE_ID, exporterSecret, 'sec', EMPTY);
}

/**
 * Build a MAC request for one response. A new ephemeral key every time: the
 * key share is what makes each MAC's secret unique to its request.
 *
 * `authorKemKey` is the author's `#atproto_kem` multikey. When it is missing
 * or unparseable the request still goes out — the host needs only its own
 * private key — but nothing here can check the answer.
 */
export async function createSpaceMacRequest(
  profile: SpaceMacProfile,
  authorKemKey: string | null,
): Promise<SpaceMacRequest> {
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ]);
  const enc = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const keyShare = p256DidKey(enc);
  const signatureParams = `("${profile}";sf);keyid="${keyShare}";tag="${profile}"`;

  let sharedSecret: Uint8Array | null = null;
  const authorKey = authorKemKey ? p256KeyFromMultikey(authorKemKey) : null;
  if (authorKey) {
    try {
      const authorPublic = await crypto.subtle.importKey(
        'raw',
        buf(authorKey),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
      const dh = new Uint8Array(
        await crypto.subtle.deriveBits({ name: 'ECDH', public: authorPublic }, ephemeral.privateKey, 256),
      );
      sharedSecret = await deriveSharedSecret(dh, enc, authorKey);
    } catch {
      sharedSecret = null;
    }
  }

  return { profile, header: `mac=${signatureParams}`, signatureParams, sharedSecret };
}

export class SpaceMacError extends Error {
  readonly xrpcError = 'InvalidSpaceMac';
}

/**
 * Pull one member's value out of a structured-field dictionary header. Good for
 * the shapes a host emits here — strings, integers, byte sequences and inner
 * lists, none of which contain a top-level comma inside a quoted string the
 * hosts produce — and no more general than that.
 */
function dictionaryMember(header: string, key: string): string | null {
  let depth = 0;
  let inString = false;
  let start = 0;
  const members: string[] = [];
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      members.push(header.slice(start, i));
      start = i + 1;
    }
  }
  members.push(header.slice(start));
  for (const member of members) {
    const trimmed = member.trim();
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    if (trimmed.slice(0, eq) === key) return trimmed.slice(eq + 1);
  }
  return null;
}

function sfString(value: string | null): string | null {
  if (!value || !value.startsWith('"') || !value.endsWith('"')) return null;
  return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
}

function sfBytes(value: string | null): Uint8Array | null {
  if (!value || !value.startsWith(':') || !value.endsWith(':')) return null;
  return base64Decode(value.slice(1, -1));
}

/**
 * Check a response's MAC and return the fields of the header it covers.
 *
 * The host answers under the parameters this app sent and re-serializes the
 * covered header canonically, so both halves of the signature base are taken
 * as they arrive rather than re-serialized here: a host that sent anything
 * else would fail the MAC, which is the correct outcome.
 */
async function verifyMac(req: SpaceMacRequest, headers: Headers, secret: Uint8Array) {
  const input = headers.get('signature-input');
  const signature = headers.get('signature');
  const covered = headers.get(req.profile);
  if (!input || !signature || !covered) throw new SpaceMacError('The host sent no MAC');
  if (dictionaryMember(input, 'mac') !== req.signatureParams) {
    throw new SpaceMacError('The host signed under parameters this request did not ask for');
  }
  const mac = sfBytes(dictionaryMember(signature, 'mac'));
  if (!mac) throw new SpaceMacError('The host sent a malformed MAC');

  const base = [
    `"${req.profile}";sf: ${covered.trim()}`,
    `"@signature-params": ${req.signatureParams}`,
  ].join('\n');
  const expected = await hmacSha256(secret, textEncoder.encode(base));
  if (!bytesEqual(expected, mac)) throw new SpaceMacError('MAC does not match');
  return covered;
}

/**
 * Verify a record response. Resolves `true` when the MAC checked out, `false`
 * when there was no secret to check it with, and throws when it failed.
 */
export async function verifySpaceRecordMac(
  req: SpaceMacRequest,
  headers: Headers,
  record: { uri: string; cid: string },
): Promise<boolean> {
  if (!req.sharedSecret) return false;
  const covered = await verifyMac(req, headers, req.sharedSecret);
  if (
    sfString(dictionaryMember(covered, 'uri')) !== record.uri ||
    sfString(dictionaryMember(covered, 'cid')) !== record.cid
  ) {
    throw new SpaceMacError('Record does not match its MAC');
  }
  return true;
}

/** The commit a response body carries, with `data` as JSON `bytes`. */
export type SpaceCommitBody = {
  ver: number;
  repo: string;
  space: string;
  rev: string;
  data: unknown;
};

/** As {@link verifySpaceRecordMac}, for a commit. */
export async function verifySpaceCommitMac(
  req: SpaceMacRequest,
  headers: Headers,
  commit: SpaceCommitBody,
): Promise<boolean> {
  if (!req.sharedSecret) return false;
  const covered = await verifyMac(req, headers, req.sharedSecret);
  const bodyData =
    typeof commit.data === 'object' && commit.data !== null
      ? base64Decode(String((commit.data as { $bytes?: unknown }).$bytes ?? ''))
      : null;
  const macData = sfBytes(dictionaryMember(covered, 'data'));
  const matches =
    dictionaryMember(covered, 'ver') === String(commit.ver) &&
    sfString(dictionaryMember(covered, 'repo')) === commit.repo &&
    sfString(dictionaryMember(covered, 'space')) === commit.space &&
    sfString(dictionaryMember(covered, 'rev')) === commit.rev &&
    !!bodyData &&
    !!macData &&
    bytesEqual(bodyData, macData);
  if (!matches) throw new SpaceMacError('Commit does not match its MAC');
  return true;
}
