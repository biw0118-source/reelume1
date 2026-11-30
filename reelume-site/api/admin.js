const { dbOn, rcmd, isAdmin, enc, getKey, getRate } = require('./_lib');

const NAMES = ['gemini', 'elevenlabs'];
const last4 = (v) => (v && v.length >= 4 ? '••••' + v.slice(-4) : v ? '••••' : '');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.ADMIN_PASSWORD) return res.status(500).json({ error: 'เซิร์ฟเวอร์ยังไม่ได้ตั้ง ADMIN_PASSWORD' });
  if (!isAdmin(req)) return res.status(401).json({ error: 'รหัสผ่านแอดมินไม่ถูกต้อง' });
  const b = req.body || {};
  try {
    if (b.action === 'login') return res.json({ ok: true });

    if (b.action === 'status') {
      const keys = {};
      for (const n of NAMES) { const k = await getKey(n); keys[n] = { set: !!k.value, last4: last4(k.value), source: k.source }; }
      const out = { db: dbOn(), keys, rate: await getRate(), imgrate: 0, voicerate: 0, elevenModel: process.env.ELEVEN_MODEL || 'eleven_v3', imgModel: process.env.IMAGE_MODEL || 'gemini-3.1-flash-image', usage: { count: 0, imgs: 0, voices: 0, usd: 0, by: {} }, recent: [] };
      if (dbOn()) {
        out.usage.count = Number(await rcmd('GET', 'usage:count')) || 0;
        out.usage.imgs = Number(await rcmd('GET', 'usage:imgs')) || 0;
        out.imgrate = Number(await rcmd('GET', 'cfg:imgrate')) || 0;
        out.voicerate = Number(await rcmd('GET', 'cfg:voicerate')) || 0;
        out.usage.voices = Number(await rcmd('GET', 'usage:voices')) || 0;
        out.usage.usd = Number(await rcmd('GET', 'usage:usd')) || 0;
        const by = (await rcmd('HGETALL', 'usage:by')) || [];
        for (let i = 0; i + 1 < by.length; i += 2) out.usage.by[by[i]] = Number(by[i + 1]);
        out.recent = ((await rcmd('LRANGE', 'usage:log', 0, 29)) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
        const sc = await rcmd('GET', 'showcase');
        out.showcase = sc ? JSON.parse(sc) : null;
      }
      return res.json(out);
    }

    if (!dbOn()) return res.status(400).json({ error: 'ยังไม่ได้เชื่อมฐานข้อมูล (ดูขั้นตอนในคู่มือ ส่วน D)' });

    if (b.action === 'setkey') {
      if (!NAMES.includes(b.name)) return res.status(400).json({ error: 'ชื่อคีย์ไม่ถูกต้อง' });
      const v = String(b.value || '').trim();
      if (!v) { await rcmd('DEL', 'cfg:key:' + b.name); return res.json({ ok: true, removed: true }); }
      if (!/^[A-Za-z0-9_\-]{20,200}$/.test(v)) return res.status(400).json({ error: 'รูปแบบคีย์ไม่ถูกต้อง (ต้องเป็นตัวอักษร/ตัวเลข ยาว 20 ตัวขึ้นไป)' });
      await rcmd('SET', 'cfg:key:' + b.name, enc(v));
      return res.json({ ok: true, last4: last4(v) });
    }

    if (b.action === 'testkey') {
      if (b.name !== 'gemini') return res.status(400).json({ error: 'ทดสอบได้เฉพาะคีย์ Gemini' });
      const k = (await getKey('gemini')).value;
      if (!k) return res.status(400).json({ error: 'ยังไม่มีคีย์' });
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': k } });
      return res.json({ ok: r.ok, status: r.status });
    }

    if (b.action === 'setrate') {
      const n = Number(b.usd);
      if (!(n > 0 && n < 5)) return res.status(400).json({ error: 'ตัวเลขไม่ถูกต้อง' });
      await rcmd('SET', 'cfg:rate', n);
      return res.json({ ok: true });
    }

    if (b.action === 'setimgrate') {
      const n = Number(b.usd);
      if (!(n >= 0 && n < 5)) return res.status(400).json({ error: 'ตัวเลขไม่ถูกต้อง' });
      await rcmd('SET', 'cfg:imgrate', n);
      return res.json({ ok: true });
    }

    if (b.action === 'setvoicerate') {
      const n = Number(b.usd);
      if (!(n >= 0 && n < 5)) return res.status(400).json({ error: 'ตัวเลขไม่ถูกต้อง' });
      await rcmd('SET', 'cfg:voicerate', n);
      return res.json({ ok: true });
    }

    if (b.action === 'setshowcase') {
      const items = Array.isArray(b.items) ? b.items.slice(0, 8) : null;
      if (!items) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
      const str = (x, n) => String(x == null ? '' : x).slice(0, n);
      const url = (x) => { const s = str(x, 500); return /^(https:\/\/|\/)/.test(s) ? s : ''; };
      const clean = items.map((it, i) => ({
        id: str(it.id || 's' + (i + 1), 40), title: str(it.title, 80), genre: str(it.genre, 40), logline: str(it.logline, 300),
        cover: url(it.cover), video: url(it.video),
        script: (it.script || []).slice(0, 30).map((x) => str(x, 300)),
        shots: (it.shots || []).slice(0, 24).map((x) => str(x, 200)),
        chars: (it.chars || []).slice(0, 6).map((c) => ({ n: str(c.n, 40), d: str(c.d, 200) })),
      }));
      await rcmd('SET', 'showcase', JSON.stringify(clean));
      return res.json({ ok: true });
    }
    if (b.action === 'resetshowcase') { await rcmd('DEL', 'showcase'); return res.json({ ok: true }); }

    return res.status(400).json({ error: 'คำสั่งไม่รู้จัก' });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 300) });
  }
};
