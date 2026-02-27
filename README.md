# Today — Todoist daily view

A small web app that shows your Todoist tasks for a chosen day, with a weekly focus section and 30-day task history.

## Features

- **Tasks for the day** — Pulls tasks scheduled for the selected date from Todoist and shows them as a list with checkboxes. Checking a box marks the task complete in Todoist.
- **Date scroll** — Use the ← / → buttons to move between days and see tasks for any date.
- **30-day history** — Past days’ tasks (what was scheduled and what you completed) are stored locally so you can look back. Today’s snapshot is saved automatically.
- **Weekly focus** — A block of 5–6 lines you can edit for the current week; it appears above the task list for any day in that week.

## Setup

### 1. Todoist API token

1. Open [Todoist → Settings → Integrations](https://app.todoist.com/app/settings/integrations).
2. Under “API token”, copy your token.

### 2. Install and run

```bash
cd ipod
npm install
```

Create a `.env` file in the project root (same folder as `package.json`):

```
TODOIST_API_TOKEN=your_token_here
```

Then start both the API server and the frontend:

```bash
npm run dev
```

- **Frontend:** http://localhost:5173  
- **API:** http://localhost:3001  

The Vite dev server proxies `/api` to the backend, so you only need to open http://localhost:5173.

### 3. Optional: run server only (e.g. production)

```bash
export TODOIST_API_TOKEN=your_token_here
npm run server
```

Build and serve the frontend from the `client/dist` folder (e.g. with `npx serve client/dist` or your host’s static hosting), and set the app’s API base URL to your server (e.g. `https://your-api.com`). Right now the client uses relative `/api` URLs, so in production you’d point the frontend at the same origin or configure your reverse proxy to forward `/api` to the Node server.

## Data storage

- **`data/history.json`** — Last 30 days of daily task snapshots (scheduled + completed).
- **`data/weekly-focus.json`** — Weekly focus lines keyed by week start date (Monday).

These are created automatically; no database is required.

## Security

- Do **not** commit `.env` or put your Todoist token in the frontend. The token is only used by the backend server.
