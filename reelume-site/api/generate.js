// Reelume: server-side proxy to Gemini Omni Flash. Keys never reach the browser.
const { dbOn, rcmd, isAdmin, isMember, getKey, getRate, mp4Seconds } = require('./_lib');

const MODEL = 'gemini-omni-1.1-flash';
const URL_ = 'https://generativelanguage.googleapis.com/v1beta/interactions';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const admin = isAdmin(req);
  if (!admin && !process.env.APP_PASSWORD) return res.status(500).json({ error: 'เซิร์ฟเวอร์ยังไม่ได้ตั้ง APP_PASSWORD' });
  if (!admin && !isMember(req)) return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  const key = (await getKey('gemini')).value;
  if (!key) return res.status(500).json({ error: 'ยังไม่มีคีย์ Gemini (ใส่ได้ในหน้าแอดมิน หรือใน Vercel)' });

  const b = req.body || {};
  const prompt = String(b.prompt || '').slice(0, 4000);
  if (!prompt) return res.status(400).json({ error: 'ไม่มี prompt' });

  let input = prompt;
  if (b.image) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(b.image));
    if (!m) return res.status(400).json({ error: 'รูปแบบภาพไม่รองรับ (ใช้ JPEG/PNG/WebP)' });
    input = [{ type: 'image', data: m[2], mime_type: m[1] }, { type: 'text', text: prompt }];
  }

  const fmt = { type: 'video' };
  if (b.aspect === '16:9' || b.aspect === '9:16') fmt.aspect_ratio = b.aspect;
  // 360p is not offered: the lowest accepted value is 720p.
  fmt.resolution = ['720p', '1080p', '4k'].includes(b.resolution) ? b.resolution : '720p';

  const body = { model: MODEL, input, response_format: fmt, background: false, store: false, stream: false };
  const t0 = Date.now();
  let r, j;
  try {
    r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
    j = await r.json();
  } catch (e) {
    return res.status(502).json({ error: 'เรียก Gemini ไม่สำเร็จ: ' + e.message });
  }
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || JSON.stringify(j.error))) || ('HTTP ' + r.status);
    return res.status(r.status === 429 ? 429 : 502).json({ error: 'Gemini: ' + String(msg).slice(0, 600) });
  }
  let data = null;
  for (const s of (j.steps || [])) {
    if (s.type !== 'model_output') continue;
    for (const c of (s.content || [])) if (c.type === 'video' && c.data) data = c.data;
  }
  if (!data) return res.status(502).json({ error: 'Gemini ตอบกลับโดยไม่มีวิดีโอ', status: j.status || null });
  const buf = Buffer.from(data, 'base64');

  // Cost log (estimate = real clip length x editable USD/second rate). Failure to log never blocks the video.
  const secs = mp4Seconds(buf);
  if (dbOn()) {
    try {
      const rate = await getRate();
      const usd = +(secs * rate).toFixed(4);
      const rec = { t: Date.now(), who: admin ? 'admin' : (b.who === 'member' ? 'member' : 'member'), shot: Number(b.shot) || 0, res: fmt.resolution, ar: fmt.aspect_ratio || 'default', sec: +secs.toFixed(2), usd, ms: Date.now() - t0, kb: Math.round(buf.length / 1024) };
      await rcmd('LPUSH', 'usage:log', JSON.stringify(rec));
      await rcmd('LTRIM', 'usage:log', 0, 499);
      await rcmd('INCR', 'usage:count');
      await rcmd('INCRBYFLOAT', 'usage:usd', usd);
      await rcmd('HINCRBYFLOAT', 'usage:by', rec.who, usd);
    } catch (e) { /* ignore */ }
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-video-seconds', String(secs.toFixed(2)));
  res.setHeader('Content-Length', String(buf.length));
  // Write in chunks (a single send() is capped near 4.5 MB on Vercel; streaming avoids that cap).
  const CH = 256 * 1024;
  for (let o = 0; o < buf.length; o += CH) {
    if (!res.write(buf.subarray(o, o + CH))) await new Promise((ok) => res.once('drain', ok));
  }
  res.end();
};
