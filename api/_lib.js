// Shared helpers: tiny Redis REST client (Upstash / Vercel Marketplace), key encryption, auth.
const crypto = require('crypto');

const RU = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const RT = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const dbOn = () => !!(RU() && RT());

async function rcmd(...args) {
  if (!dbOn()) throw new Error('NO_DB');
  const r = await fetch(RU(), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RT(), 'Content-Type': 'application/json' },
    body: JSON.stringify(args.map(String)),
  });
  const j = await r.json();
  if (j.error) throw new Error('DB: ' + j.error);
  return j.result;
}

function same(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
const isAdmin = (req) => !!process.env.ADMIN_PASSWORD && same(req.headers['x-reelume-admin'], process.env.ADMIN_PASSWORD);
const isMember = (req) => !!process.env.APP_PASSWORD && same(req.headers['x-reelume-pass'], process.env.APP_PASSWORD);

// API keys are stored encrypted (AES-256-GCM). Secret = ENC_SECRET, or ADMIN_PASSWORD if not set.
function encKey() {
  return crypto.createHash('sha256').update(String(process.env.ENC_SECRET || process.env.ADMIN_PASSWORD || '')).digest();
}
function enc(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
function dec(s) {
  const [iv, tag, ct] = String(s).split('.').map((x) => Buffer.from(x, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

const ENVNAME = { gemini: 'GEMINI_API_KEY', elevenlabs: 'ELEVENLABS_API_KEY' };
// Returns { value, source } where source is 'admin' (saved from the admin page), 'env' or ''.
async function getKey(name) {
  if (dbOn()) {
    try {
      const v = await rcmd('GET', 'cfg:key:' + name);
      if (v) return { value: dec(v), source: 'admin' };
    } catch (e) { /* fall through to env */ }
  }
  const e = process.env[ENVNAME[name]];
  return e ? { value: e, source: 'env' } : { value: '', source: '' };
}

async function getRate() {
  try { if (dbOn()) { const v = await rcmd('GET', 'cfg:rate'); if (v) return Number(v); } } catch (e) {}
  return 0.10; // USD per second at 720p, from third-party price listings; editable on the admin page
}

// Read the clip length from the MP4 'mvhd' atom (seconds), or 0 if not found.
function mp4Seconds(buf) {
  const i = buf.indexOf('mvhd');
  if (i < 0 || i + 32 > buf.length) return 0;
  const v = buf[i + 4];
  try {
    if (v === 1) return Number(buf.readBigUInt64BE(i + 28)) / buf.readUInt32BE(i + 24);
    return buf.readUInt32BE(i + 20) / buf.readUInt32BE(i + 16);
  } catch (e) { return 0; }
}

module.exports = { dbOn, rcmd, same, isAdmin, isMember, enc, dec, getKey, getRate, mp4Seconds };
