// Reelume: server-side image generation via Gemini (Nano Banana family). Keys never reach the browser.
const { dbOn, rcmd, isAdmin, isMember, getKey } = require('./_lib');

const MODEL = process.env.IMAGE_MODEL || 'gemini-3.1-flash-image';
const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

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

  const parts = [];
  for (const r of (Array.isArray(b.refs) ? b.refs.slice(0, 3) : [])) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(r));
    if (!m) return res.status(400).json({ error: 'รูปแบบภาพอ้างอิงไม่รองรับ (ใช้ JPEG/PNG/WebP)' });
    parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }
  parts.push({ text: prompt });

  const image = { imageSize: '1K' };
  if (RATIOS.includes(b.aspect)) image.aspectRatio = b.aspect;
  const body = { contents: [{ parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], responseFormat: { image } } };

  const t0 = Date.now();
  let r, j;
  try {
    r = await fetch('https://generativelanguage.googleapis.com/v1/models/' + MODEL + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
    });
    j = await r.json();
  } catch (e) {
    return res.status(502).json({ error: 'เรียก Gemini ไม่สำเร็จ: ' + e.message });
  }
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || JSON.stringify(j.error))) || ('HTTP ' + r.status);
    return res.status(r.status === 429 ? 429 : 502).json({ error: 'Gemini (' + MODEL + '): ' + String(msg).slice(0, 600) });
  }

  // Take the last non-thought image part; collect any text so a refusal is explained.
  let img = null, text = '';
  const cand = (j.candidates || [])[0] || {};
  for (const p of ((cand.content || {}).parts || [])) {
    if (p.thought) continue;
    const d = p.inlineData || p.inline_data;
    if (d && d.data) img = { mime: d.mimeType || d.mime_type || 'image/png', data: d.data };
    else if (p.text) text += p.text + ' ';
  }
  if (!img) {
    const why = (j.promptFeedback && j.promptFeedback.blockReason) || cand.finishReason || '';
    return res.status(502).json({ error: 'Gemini ไม่ส่งภาพกลับมา' + (why ? ' (' + why + ')' : '') + (text ? ': ' + text.trim().slice(0, 300) : '') });
  }
  const buf = Buffer.from(img.data, 'base64');

  if (dbOn()) {
    try {
      const rate = Number(await rcmd('GET', 'cfg:imgrate')) || 0;
      const rec = { t: Date.now(), type: 'image', who: admin ? 'admin' : 'member', shot: Number(b.shot) || 0, res: '1K', ar: image.aspectRatio || 'default', sec: 0, usd: rate, ms: Date.now() - t0, kb: Math.round(buf.length / 1024), kind: String(b.kind || 'shot').slice(0, 10) };
      await rcmd('LPUSH', 'usage:log', JSON.stringify(rec));
      await rcmd('LTRIM', 'usage:log', 0, 499);
      await rcmd('INCR', 'usage:imgs');
      if (rate) { await rcmd('INCRBYFLOAT', 'usage:usd', rate); await rcmd('HINCRBYFLOAT', 'usage:by', rec.who, rate); }
    } catch (e) { /* ignore */ }
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', img.mime);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', String(buf.length));
  res.end(buf);
};
