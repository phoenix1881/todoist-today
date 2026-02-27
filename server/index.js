import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const FOCUS_FILE = path.join(DATA_DIR, 'weekly-focus.json');

const app = express();
app.use(cors());
app.use(express.json());

// Deprecated: api.todoist.com/rest/v1 and rest/v2 return 410. Use /api/v1.
const TODOIST_API = 'https://api.todoist.com/api/v1';
const token = process.env.TODOIST_API_TOKEN;

function todoistHeaders() {
  if (!token) throw new Error('TODOIST_API_TOKEN is not set');
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function ensureDataDir() {
  if (!existsSync(DATA_DIR)) await mkdir(DATA_DIR, { recursive: true });
}

async function readHistory() {
  await ensureDataDir();
  if (!existsSync(HISTORY_FILE)) return {};
  const raw = await readFile(HISTORY_FILE, 'utf-8');
  return JSON.parse(raw);
}

async function writeHistory(data) {
  await ensureDataDir();
  await writeFile(HISTORY_FILE, JSON.stringify(data, null, 2));
}

async function readFocus() {
  await ensureDataDir();
  if (!existsSync(FOCUS_FILE)) return {};
  const raw = await readFile(FOCUS_FILE, 'utf-8');
  return JSON.parse(raw);
}

async function writeFocus(data) {
  await ensureDataDir();
  await writeFile(FOCUS_FILE, JSON.stringify(data, null, 2));
}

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

function trimHistory(history, keepDays = 30) {
  const keys = Object.keys(history).sort();
  if (keys.length <= keepDays) return history;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - keepDays);
  const cutKey = toDateKey(cutoff);
  const out = {};
  for (const k of keys) {
    if (k >= cutKey) out[k] = history[k];
  }
  return out;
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
  // For "today", Todoist's `today` filter returns overdue + a bunch of other tasks.
  // We use it as a broad net, then hard-filter by due date on our side so we only
  // keep tasks whose due date is <= today (overdue + due-today).
  // For arbitrary dates, we stick with `due: YYYY-MM-DD` and only keep exact matches.
  const filter = includeOverdue ? 'today' : `due: ${dateStr}`;

  const all = [];
  let cursor = null;
  // Safety cap: we don't expect many pages for personal accounts.
  for (let i = 0; i < 20; i++) {
    const page = await fetchTodoistTasksPage({ filter, cursor });
    all.push(...page.results);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }

  const normalized = all.map(normalizeTodoistTask);

  if (includeOverdue) {
    // Only tasks with a due date, and due on or before the given date
    return normalized.filter((t) => t.due && t.due <= dateStr);
  }

  // Only tasks whose due date matches this exact calendar day
  return normalized.filter((t) => t.due === dateStr);
}

// GET /api/tasks?date=YYYY-MM-DD
// Returns tasks for that date: from Todoist for today/future, from history for past.
app.get('/api/tasks', async (req, res) => {
  try {
    const dateStr = req.query.date || toDateKey(new Date());
    const history = await readHistory();
    const todayKey = toDateKey(new Date());
     const target = new Date(dateStr + 'T12:00:00');
     const todayDate = new Date(todayKey + 'T12:00:00');
     const diffDays = Math.round((target - todayDate) / 86400000);

    if (diffDays > 0) {
      // Future day: fetch from Todoist only (no overdue semantics)
      const tasks = await fetchTodoistTasksForDate(dateStr, { includeOverdue: false });
      return res.json({
        date: dateStr,
        tasks: tasks.map((t) => ({ ...t, completed: false })),
        source: 'todoist',
      });
    }

    if (diffDays < -1) {
      // Older than yesterday: use frozen history only
      const day = history[dateStr] || { tasks: [] };
      return res.json({
        date: dateStr,
        tasks: day.tasks || [],
        source: 'history',
      });
    }

    // Today or yesterday: keep these days "live" and merge Todoist with history.
    const live = await fetchTodoistTasksForDate(dateStr, { includeOverdue: diffDays === 0 });
    const saved = history[dateStr] || { tasks: [] };
    const completedIds = new Set(
      (saved.tasks || []).filter((t) => t.completed).map((t) => String(t.id))
    );
    const tasks = live.map((t) => ({
      ...t,
      completed: completedIds.has(String(t.id)) || t.completed,
    }));

    // Persist snapshot for history (so tomorrow we have it, and for yesterday we keep it fresh)
    const newHistory = { ...history, [dateStr]: { tasks, updatedAt: new Date().toISOString() } };
    await writeHistory(trimHistory(newHistory));

    return res.json({ date: dateStr, tasks, source: 'todoist' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/tasks/:id/complete
// Mark task complete in Todoist and update today's history
app.post('/api/tasks/:id/complete', async (req, res) => {
  try {
    const id = req.params.id;
    const url = `${TODOIST_API}/tasks/${id}/close`;
    await fetch(url, { method: 'POST', headers: todoistHeaders() });
  } catch (e) {
    // If Todoist fails (e.g. already closed), still update local state
  }
  try {
    const todayKey = toDateKey(new Date());
    const history = await readHistory();
    const day = history[todayKey] || { tasks: [] };
    const tasks = (day.tasks || []).map((t) =>
      String(t.id) === String(req.params.id) ? { ...t, completed: true } : t
    );
    const newHistory = { ...history, [todayKey]: { ...day, tasks, updatedAt: new Date().toISOString() } };
    await writeHistory(trimHistory(newHistory));
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/weekly-focus?date=YYYY-MM-DD  (returns focus for the week containing this date)
app.get('/api/weekly-focus', async (req, res) => {
  try {
    const dateStr = req.query.date || toDateKey(new Date());
    const weekKey = getWeekStart(dateStr);
    const focus = await readFocus();
    const lines = focus[weekKey] || [];
    return res.json({ weekStart: weekKey, lines });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/weekly-focus  body: { weekStart: "YYYY-MM-DD", lines: string[] }
app.put('/api/weekly-focus', async (req, res) => {
  try {
    const { weekStart, lines } = req.body;
    if (!weekStart || !Array.isArray(lines)) return res.status(400).json({ error: 'weekStart and lines required' });
    const focus = await readFocus();
    focus[weekStart] = lines.slice(0, 6);
    await writeFocus(focus);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server at http://localhost:${PORT} (Todoist: ${TODOIST_API})`));
