import { kv } from '@vercel/kv';

function toDateKey(d) {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}

function getWeekStart(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return toDateKey(d);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const dateStr = (req.query.date || toDateKey(new Date()));
      const weekKey = getWeekStart(dateStr);
      const lines = (await kv.get(`focus:${weekKey}`)) || [];
      res.status(200).json({ weekStart: weekKey, lines });
      return;
    }

    if (req.method === 'PUT') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const { weekStart, lines } = body;
      if (!weekStart || !Array.isArray(lines)) {
        res.status(400).json({ error: 'weekStart and lines required' });
        return;
      }
      await kv.set(`focus:${weekStart}`, lines.slice(0, 6));
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
}

