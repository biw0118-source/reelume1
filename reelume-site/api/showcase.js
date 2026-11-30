// Public, read-only: returns the showcase list the admin saved (or {items:null} to use the built-in defaults).
const { dbOn, rcmd } = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (!dbOn()) return res.status(200).json({ items: null });
  try {
    const v = await rcmd('GET', 'showcase');
    return res.status(200).json({ items: v ? JSON.parse(v) : null });
  } catch (e) { return res.status(200).json({ items: null }); }
};
