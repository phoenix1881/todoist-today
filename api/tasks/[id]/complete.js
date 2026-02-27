import { kv } from '@vercel/kv';

const TODOIST_API = 'https://api.todoist.com/api/v1';
const token = process.env.TODOIST_API_TOKEN;

function todoistHeaders() {
  if (!token) throw new Error('TODOIST_API_TOKEN is not set');
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function toDateKey(d) {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const { id } = req.query;

  try {
    await fetch(`${TODOIST_API}/tasks/${id}/close`, {
      method: 'POST',
      headers: todoistHeaders(),
    }).catch(() => {});
  } catch {
    // ignore Todoist error, still try to update local history
  }

  try {
    const todayKey = toDateKey(new Date());
    const key = `history:${todayKey}`;
    const day = (await kv.get(key)) || { tasks: [] };
    const tasks = (day.tasks || []).map((t) =>
      String(t.id) === String(id) ? { ...t, completed: true } : t,
    );
    await kv.set(key, { ...day, tasks, updatedAt: new Date().toISOString() });
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
}

