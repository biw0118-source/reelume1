// Lists the voices available to the saved ElevenLabs key so the studio can offer real voices.
const { isAdmin, isMember, getKey } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!isAdmin(req) && !isMember(req)) return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  const key = (await getKey('elevenlabs')).value;
  if (!key) return res.status(500).json({ error: 'ยังไม่มีคีย์ ElevenLabs' });
  let r, j;
  try {
    r = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
    j = await r.json();
  } catch (e) { return res.status(502).json({ error: 'เรียก ElevenLabs ไม่สำเร็จ: ' + e.message }); }
  if (!r.ok) {
    const d = j && j.detail; const msg = d ? (typeof d === 'string' ? d : (d.message || JSON.stringify(d))) : 'HTTP ' + r.status;
    return res.status(r.status === 401 ? 401 : 502).json({ error: 'ElevenLabs ' + r.status + ': ' + String(msg).slice(0, 400) });
  }
  const voices = (j.voices || []).map((v) => ({ id: v.voice_id, name: v.name, cat: v.category || '', labels: v.labels || {} })).filter((v) => v.id && v.name);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ voices });
};
