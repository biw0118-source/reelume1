// Reelume: Gemini writes the dialogue lines (Thai) for each shot; ElevenLabs then voices them (api/voice.js).
const { dbOn, rcmd, isAdmin, isMember, getKey } = require('./_lib');

// Text model: override with TEXT_MODEL in Vercel if this id changes.
const MODEL = process.env.TEXT_MODEL || 'gemini-3-flash-preview';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const admin = isAdmin(req);
  if (!admin && !process.env.APP_PASSWORD) return res.status(500).json({ error: 'เซิร์ฟเวอร์ยังไม่ได้ตั้ง APP_PASSWORD' });
  if (!admin && !isMember(req)) return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  const key = (await getKey('gemini')).value;
  if (!key) return res.status(500).json({ error: 'ยังไม่มีคีย์ Gemini (ใส่ได้ในหน้าแอดมิน หรือใน Vercel)' });

  const b = req.body || {};
  const shots = (Array.isArray(b.shots) ? b.shots : []).slice(0, 40).map((s) => String(s || '').slice(0, 400));
  const chars = (Array.isArray(b.chars) ? b.chars : []).slice(0, 8).map((c) => ({ n: String((c && c.n) || '').slice(0, 40), desc: String((c && c.desc) || '').slice(0, 300) })).filter((c) => c.n);
  if (!shots.length) return res.status(400).json({ error: 'ไม่มีช็อต' });
  if (!chars.length) return res.status(400).json({ error: 'ไม่มีตัวละคร (สร้างตัวละครก่อน)' });
  const title = String(b.title || '').slice(0, 120);

  const prompt = 'You are a screenwriter for short films. Write natural spoken Thai dialogue.\n' +
    (title ? 'Film: ' + title + '\n' : '') +
    'Characters (use these exact names):\n' + chars.map((c) => '- ' + c.n + ': ' + c.desc).join('\n') +
    '\nShots (numbered from 1):\n' + shots.map((s, i) => (i + 1) + '. ' + s).join('\n') +
    '\n\nFor each shot decide whether a character speaks. A shot may have no dialogue (silent shot). ' +
    'Each line must be ONE short sentence in Thai that fits in about 3 seconds (max 60 characters), in character, and must fit what is happening in the shot. ' +
    'Do not write narration or stage directions.\n' +
    'Reply with ONLY a JSON array, no markdown, in this shape: [{"shot":1,"character":"<name>","line":"<Thai line>"}]. Omit silent shots.';

  const t0 = Date.now();
  let r, j;
  try {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
    j = await r.json();
  } catch (e) {
    return res.status(502).json({ error: 'เรียก Gemini ไม่สำเร็จ: ' + e.message });
  }
  if (!r.ok) {
    const m = (j && j.error && j.error.message) || ('HTTP ' + r.status);
    return res.status(r.status === 429 || r.status === 401 || r.status === 403 ? r.status : 502).json({ error: 'Gemini (' + MODEL + ') ' + r.status + ': ' + String(m).slice(0, 500) + (r.status === 404 ? ' — ชื่อโมเดลอาจเปลี่ยน ตั้ง TEXT_MODEL ใน Vercel' : '') });
  }
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  const txt = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
  let arr = null;
  try {
    const m = /\[[\s\S]*\]/.exec(txt);
    arr = m ? JSON.parse(m[0]) : null;
  } catch (e) { arr = null; }
  if (!Array.isArray(arr)) return res.status(502).json({ error: 'Gemini ตอบกลับในรูปแบบที่อ่านไม่ได้: ' + txt.slice(0, 200) });
  const names = chars.map((c) => c.n);
  const lines = [];
  for (const x of arr) {
    const i = Number(x && x.shot) - 1, c = String((x && x.character) || ''), t = String((x && x.line) || '').trim();
    if (!(i >= 0 && i < shots.length) || !t || !names.includes(c)) continue;
    if (lines.some((l) => l.i === i)) continue;
    lines.push({ i, c, t: t.slice(0, 120) });
  }

  if (dbOn()) {
    try {
      const um = j.usageMetadata || {};
      const rec = { t: Date.now(), type: 'text', who: admin ? 'admin' : 'member', shot: 0, res: MODEL, ar: String(um.totalTokenCount || 0) + ' tokens', sec: 0, usd: 0, ms: Date.now() - t0, kb: 0 };
      await rcmd('LPUSH', 'usage:log', JSON.stringify(rec));
      await rcmd('LTRIM', 'usage:log', 0, 499);
      await rcmd('INCR', 'usage:texts');
    } catch (e) { /* ignore */ }
  }
  res.status(200).json({ lines, model: MODEL });
};
