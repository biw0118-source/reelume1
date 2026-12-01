// Reelume: text -> speech via ElevenLabs (real). Key never reaches the browser.
const { dbOn, rcmd, isAdmin, isMember, getKey } = require('./_lib');

// Thai is supported by eleven_v3 / eleven_v4 (not by multilingual_v2 or flash). Override with ELEVEN_MODEL.
const MODEL = process.env.ELEVEN_MODEL || 'eleven_v3';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const admin = isAdmin(req);
  if (!admin && !process.env.APP_PASSWORD) return res.status(500).json({ error: 'เซิร์ฟเวอร์ยังไม่ได้ตั้ง APP_PASSWORD' });
  if (!admin && !isMember(req)) return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  const key = (await getKey('elevenlabs')).value;
  if (!key) return res.status(500).json({ error: 'ยังไม่มีคีย์ ElevenLabs (ใส่ได้ในหน้าแอดมิน หรือใน Vercel ชื่อ ELEVENLABS_API_KEY)' });

  const b = req.body || {};
  const text = String(b.text || '').trim().slice(0, 1500);
  const voice = String(b.voice_id || '');
  if (!text) return res.status(400).json({ error: 'ไม่มีข้อความ' });
  if (!/^[A-Za-z0-9]{10,40}$/.test(voice)) return res.status(400).json({ error: 'voice_id ไม่ถูกต้อง (เลือกเสียงในขั้นตัวละครก่อน)' });
  const speed = Math.min(1.2, Math.max(0.7, Number(b.speed) || 1));

  const t0 = Date.now();
  let r;
  try {
    r = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + voice + '?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({ text, model_id: MODEL, language_code: 'th', voice_settings: { stability: 0.5, similarity_boost: 0.75, speed } }),
    });
  } catch (e) {
    return res.status(502).json({ error: 'เรียก ElevenLabs ไม่สำเร็จ: ' + e.message });
  }
  if (!r.ok) {
    let msg = '';
    try { const j = await r.json(); msg = j.detail ? (typeof j.detail === 'string' ? j.detail : (j.detail.message || JSON.stringify(j.detail))) : JSON.stringify(j); } catch (e) { msg = 'HTTP ' + r.status; }
    return res.status(r.status === 401 || r.status === 402 || r.status === 429 ? r.status : 502).json({ error: 'ElevenLabs (' + MODEL + ') ' + r.status + ': ' + String(msg).slice(0, 500) });
  }
  const buf = Buffer.from(await r.arrayBuffer());

  if (dbOn()) {
    try {
      const rate = Number(await rcmd('GET', 'cfg:voicerate')) || 0; // USD per 1,000 characters, set on the admin page
      const usd = +(text.length / 1000 * rate).toFixed(5);
      const rec = { t: Date.now(), type: 'voice', who: admin ? 'admin' : 'member', shot: Number(b.shot) || 0, res: MODEL, ar: String(text.length) + ' ตัวอักษร', sec: 0, usd, ms: Date.now() - t0, kb: Math.round(buf.length / 1024) };
      await rcmd('LPUSH', 'usage:log', JSON.stringify(rec));
      await rcmd('LTRIM', 'usage:log', 0, 499);
      await rcmd('INCR', 'usage:voices');
      if (usd) { await rcmd('INCRBYFLOAT', 'usage:usd', usd); await rcmd('HINCRBYFLOAT', 'usage:by', rec.who, usd); }
    } catch (e) { /* ignore */ }
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', String(buf.length));
  res.end(buf);
};
