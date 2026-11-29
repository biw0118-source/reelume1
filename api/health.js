const { dbOn, getKey } = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const g = await getKey('gemini');
  res.status(200).json({ ok: true, app: 'reelume', ready: !!(g.value && (process.env.APP_PASSWORD || process.env.ADMIN_PASSWORD)), db: dbOn() });
};
