import { useState, useEffect, useCallback } from 'react'
import './App.css'

function formatDateKey(d) {
  return d.toISOString().slice(0, 10)
}

function formatDisplayDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00')
  const today = formatDateKey(new Date())
  if (dateStr === today) return 'Today'
  const yesterday = formatDateKey(new Date(Date.now() - 864e5))
  if (dateStr === yesterday) return 'Yesterday'
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined })
}

function getDateParts(dateStr) {
  const d = new Date(dateStr + 'T12:00:00')
  return {
    iso: dateStr,
    dayNumber: d.getDate(),
    weekday: d.toLocaleDateString('en-US', { weekday: 'long' }),
    shortWeekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
    month: d.toLocaleDateString('en-US', { month: 'long' }),
    shortMonth: d.toLocaleDateString('en-US', { month: 'short' }),
  }
}

function getWeekStart(dateStr) {
  const d = new Date(dateStr + 'T12:00:00')
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  return formatDateKey(d)
}

function shiftDate(dateStr, delta) {
  const d = new Date(dateStr + 'T12:00:00')
  d.setDate(d.getDate() + delta)
  return formatDateKey(d)
}

export default function App() {
  const [selectedDate, setSelectedDate] = useState(() => formatDateKey(new Date()))
  const [taskCache, setTaskCache] = useState({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [focusLines, setFocusLines] = useState([])
  const [focusEditing, setFocusEditing] = useState(false)
  const [focusDraft, setFocusDraft] = useState('')

  const fetchTasks = useCallback(async (date, { background = false } = {}) => {
    if (background) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      const res = await fetch(`/api/tasks?date=${date}`)
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      const tasks = data.tasks || []
      setTaskCache((prev) => ({
        ...prev,
        [date]: { tasks, fetchedAt: Date.now() },
      }))
    } catch (e) {
      setError(e.message)
    } finally {
      if (background) {
        setRefreshing(false)
      } else {
        setLoading(false)
      }
    }
  }, [])

  const fetchFocus = useCallback(async (date) => {
    try {
      const res = await fetch(`/api/weekly-focus?date=${date}`)
      if (!res.ok) return
      const data = await res.json()
      setFocusLines(data.lines || [])
      setFocusDraft((data.lines || []).join('\n'))
    } catch (_) {
      setFocusLines([])
      setFocusDraft('')
    }
  }, [])

  useEffect(() => {
    const hasCached = !!taskCache[selectedDate]
    fetchTasks(selectedDate, { background: hasCached })
  }, [selectedDate, fetchTasks])

  // Poll for changes while viewing a given day (mainly today).
  useEffect(() => {
    const todayKey = formatDateKey(new Date())
    if (selectedDate !== todayKey) return undefined

    const id = setInterval(() => {
      fetchTasks(selectedDate, { background: true })
    }, 60000)
    return () => clearInterval(id)
  }, [selectedDate, fetchTasks])

  useEffect(() => {
    fetchFocus(selectedDate)
  }, [selectedDate, fetchFocus])

  const goDate = (delta) => {
    const d = new Date(selectedDate + 'T12:00:00')
    d.setDate(d.getDate() + delta)
    setSelectedDate(formatDateKey(d))
  }

  const completeTask = async (id) => {
    try {
      await fetch(`/api/tasks/${id}/complete`, { method: 'POST' })
      setTaskCache((prev) => {
        const entry = prev[selectedDate]
        if (!entry) return prev
        return {
          ...prev,
          [selectedDate]: {
            ...entry,
            tasks: entry.tasks.map((t) =>
              t.id === id || String(t.id) === String(id) ? { ...t, completed: true } : t,
            ),
          },
        }
      })
    } catch (_) {}
  }

  const saveFocus = async () => {
    const weekStart = getWeekStart(selectedDate)
    const lines = focusDraft
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6)
    try {
      await fetch('/api/weekly-focus', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekStart, lines }),
      })
      setFocusLines(lines)
      setFocusEditing(false)
    } catch (_) {}
  }

  const currentParts = getDateParts(selectedDate)
  const prevDate = shiftDate(selectedDate, -1)
  const nextDate = shiftDate(selectedDate, 1)
  const prevParts = getDateParts(prevDate)
  const nextParts = getDateParts(nextDate)

  const primaryFocus = focusLines[0] || 'Weekly Review'
  const secondaryFocus = focusLines.slice(1)

  const currentTasksEntry = taskCache[selectedDate]
  const tasks = currentTasksEntry?.tasks || []
  const hasCachedTasks = !!currentTasksEntry
  const isLoading = loading && !hasCachedTasks
  const isRefreshing = refreshing && hasCachedTasks

  const overdueTasks = tasks.filter((t) => t.due && t.due < selectedDate)
  const dayTasks = tasks.filter((t) => !t.due || t.due === selectedDate)

  return (
    <div className="app">
      <header className="header">
        <h1>Today</h1>
        <div className="date-nav">
          <button
            type="button"
            className="nav-btn"
            onClick={() => goDate(-1)}
            aria-label="Previous day"
          >
            ←
          </button>
          <time className="date-label" dateTime={selectedDate}>
            {formatDisplayDate(selectedDate)}
          </time>
          <button
            type="button"
            className="nav-btn"
            onClick={() => goDate(1)}
            aria-label="Next day"
          >
            →
          </button>
        </div>
      </header>
      <div className="card-column">
        <section className="weekly-focus">
          <h2>Weekly focus</h2>
          {focusEditing ? (
            <div className="focus-edit">
              <textarea
                value={focusDraft}
                onChange={(e) => setFocusDraft(e.target.value)}
                placeholder="One focus per line (up to 6 lines)"
                rows={6}
              />
              <div className="focus-actions">
                <button type="button" onClick={saveFocus}>
                  Save
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setFocusEditing(false)
                    setFocusDraft(focusLines.join('\n'))
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div
              className="focus-display"
              onClick={() => setFocusEditing(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setFocusEditing(true)}
            >
              {focusLines.length ? (
                focusLines.map((line, i) => <p key={i}>{line}</p>)
              ) : (
                <p className="placeholder">Tap to add 5–6 weekly focus lines</p>
              )}
            </div>
          )}
        </section>

        <section className="tasks">
          <div className="tasks-header">
            <h2>{formatDisplayDate(selectedDate)}</h2>
            {isRefreshing && <span className="pill pill--subtle">Updating…</span>}
          </div>
          {error && <p className="error">{error}</p>}
          {isLoading ? (
            <p className="loading">Loading…</p>
          ) : (
            <>
              {overdueTasks.length === 0 && dayTasks.length === 0 && !error && (
                <p className="empty">No tasks for this day</p>
              )}

              {overdueTasks.length > 0 && (
                <div className="tasks-group">
                  <h3 className="tasks-subheading">Overdue</h3>
                  <ul className="task-list">
                    {overdueTasks.map((task) => (
                      <li key={task.id} className="task-item task-item--overdue">
                        <label className={task.completed ? 'completed' : ''}>
                          <input
                            type="checkbox"
                            checked={task.completed}
                            onChange={() => !task.completed && completeTask(task.id)}
                            disabled={task.completed}
                          />
                          <span>{task.content}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {dayTasks.length > 0 && (
                <div className="tasks-group">
                  {overdueTasks.length > 0 && (
                    <h3 className="tasks-subheading">Due {formatDisplayDate(selectedDate)}</h3>
                  )}
                  <ul className="task-list">
                    {dayTasks.map((task) => (
                      <li key={task.id} className="task-item">
                        <label className={task.completed ? 'completed' : ''}>
                          <input
                            type="checkbox"
                            checked={task.completed}
                            onChange={() => !task.completed && completeTask(task.id)}
                            disabled={task.completed}
                          />
                          <span>{task.content}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
