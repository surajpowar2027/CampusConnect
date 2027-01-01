# CampusConnect API

Flask API for browsing events and managing registrations with Supabase.

## API routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/events` | Browse events |
| GET | `/api/events/<id>` | Get event details |
| POST | `/api/registrations` | Register a user for an event |
| GET | `/api/me/registrations?user_id=<uuid>` | List a user's registrations |
| GET | `/api/events/<id>/registrations` | List event registrations |

The API has no application authentication or authorization. The caller supplies `user_id` for registration operations. CORS allows requests from any origin.

## Local development

Use Python 3.13, create and activate a virtual environment, then install dependencies:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r Backend\requirements.txt
```

Copy `Backend/.env.example` to `Backend/.env` and fill in the Supabase project URL and publishable key. Then start the server:

```powershell
python Backend\app.py
```

The API root at `/` returns a service and endpoint listing. The app requires `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` at startup.

## Deploy on Render

Create a new **Blueprint** from this repository and select the root `render.yaml`. Render will install `Backend/requirements.txt` and start the service with Gunicorn. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in the service's environment settings; do not commit real values.

The Supabase project must permit the requested database operations through its API/database policies. Deployment does not change Supabase policies.

## React frontend

The React/Vite app is in `Frontend/`. Start the Flask API as above, then run:

```powershell
cd Frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Set `VITE_API_URL` to the Flask API origin if it is not `http://127.0.0.1:5000`.
The app has a Student/Organizer workspace switch and refreshes events and registration rosters every 12 seconds. Since the API has no authentication, the student workspace asks for an existing `users.id` UUID; organizer actions are not access controlled.
The current Supabase `events` table exposes `id`, `organizer_id`, `title`, `capacity`, and `status`. Event create/edit uses these columns; provide the organizer's existing user UUID as the workspace ID. The UI does not send unsupported event detail columns.

### Vercel frontend

Create a Vercel project from this repository with **Root Directory** set to `Frontend`. `Frontend/vercel.json` sets the Vite build command, `npm ci` install, `dist` output, and SPA fallback. Set the Vercel environment variable `VITE_API_URL` to the Render web service's public **HTTPS origin** (for example, `https://<render-service>.onrender.com`, without `/api` or a trailing slash) for Production, Preview, and Development as needed. The frontend deliberately does not fall back to localhost in production.

### One-time capacity setup

Registration and cancellation use event-row locks from `Backend/registration_capacity.sql` to serialize seat changes. Run that file in the Supabase SQL editor after resolving any duplicate `(user_id, event_id)` registrations. It also adds the anonymous write policies needed by this no-auth API. Those policies mean any caller with the public API key can create, edit, or delete events and registrations; `organizer_id` is a UI grouping field, not access control. The file creates the unique index plus `register_for_event` and `cancel_registration`. Cancelling the last seat from an event marked `Full` reopens it; an organizer-closed event remains closed.
