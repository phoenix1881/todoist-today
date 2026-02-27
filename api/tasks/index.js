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

function normalizeTodoistTask(t) {
  const dueRaw = t?.due
    ? typeof t.due === 'object'
      ? t.due.date
      : t.due
    : null;
  const due = typeof dueRaw === 'string' ? dueRaw.slice(0, 10) : null;

  return {
    id: t.id,
    content: t.content,
    completed: t.checked ?? t.is_completed ?? false,
    due,
  };
}

async function fetchTodoistTasksPage({ filter, cursor }) {
  const url = new URL(`${TODOIST_API}/tasks`);
  if (filter) url.searchParams.set('filter', filter);
  if (cursor) url.searchParams.set('cursor', cursor);

  const res = await fetch(url.toString(), { headers: todoistHeaders() });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Todoist: ${res.status} ${err}`);
  }

  const data = await res.json();
  const results = Array.isArray(data) ? data : (data.results || data.items || []);
  const nextCursor = Array.isArray(data) ? null : (data.next_cursor || data.nextCursor || null);
  return { results, nextCursor };
}

async function fetchTodoistTasksForDate(dateStr, { includeOverdue = false } = {}) {
  const filter = includeOverdue ? 'today' : `due: ${dateStr}`;

  const all = [];
  let cursor = null;
  for (let i = 0; i < 20; i++) {
    const page = await fetchTodoistTasksPage({ filter, cursor });
    all.push(...page.results);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }

  const normalized = all.map(normalizeTodoistTask);

  if (includeOverdue) {
    return normalized.filter((t) => t.due && t.due <= dateStr);
  }

  return normalized.filter((t) => t.due === dateStr);
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const dateStr = (req.query.date || toDateKey(new Date()));
    const todayKey = toDateKey(new Date());
    const target = new Date(dateStr + 'T12:00:00');
    const todayDate = new Date(todayKey + 'T12:00:00');
    const diffDays = Math.round((target - todayDate) / 86400000);

    const historyKey = `history:${dateStr}`;

    if (diffDays > 0) {
      const tasks = await fetchTodoistTasksForDate(dateStr, { includeOverdue: false });
      res.status(200).json({
        date: dateStr,
        tasks: tasks.map((t) => ({ ...t, completed: false })),
        source: 'todoist',
      });
      return;
    }

    if (diffDays < -1) {
      const day = (await kv.get(historyKey)) || { tasks: [] };
      res.status(200).json({
        date: dateStr,
        tasks: day.tasks || [],
        source: 'history',
      });
      return;
    }

    // Today or yesterday
    const live = await fetchTodoistTasksForDate(dateStr, { includeOverdue: diffDays === 0 });
    const saved = (await kv.get(historyKey)) || { tasks: [] };
    const completedIds = new Set(
      (saved.tasks || []).filter((t) => t.completed).map((t) => String(t.id)),
    );
    const tasks = live.map((t) => ({
      ...t,
      completed: completedIds.has(String(t.id)) || t.completed,
    }));

    await kv.set(historyKey, { tasks, updatedAt: new Date().toISOString() });

    res.status(200).json({ date: dateStr, tasks, source: 'todoist' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
}

