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
