import os
from pathlib import Path
from uuid import UUID

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv(Path(__file__).with_name(".env"))

app = Flask(__name__)

supabase_url = os.environ.get("SUPABASE_URL")
supabase_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
if not supabase_url or not supabase_key:
    raise RuntimeError("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set")

supabase: Client = create_client(supabase_url, supabase_key)


@app.after_request
def enable_cors(response):
    # Public API: allow browser requests from any origin, without cookie credentials.
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    return response


def valid_uuid(value):
    try:
        return str(UUID(str(value)))
    except (TypeError, ValueError, AttributeError):
        return None


def database_error(error):
    return jsonify({"error": "Database request failed", "details": error.message}), 500


@app.get("/")
def index():
    return jsonify({"service": "CampusConnect API", "endpoints": [
        "GET /api/events",
        "GET /api/events/<id>",
        "POST /api/registrations",
        "GET /api/me/registrations?user_id=<uuid>",
        "GET /api/events/<id>/registrations",
        "GET /api/events/<id>/registration-count",
        "POST /api/events",
        "PATCH /api/events/<id>",
        "DELETE /api/events/<id>",
        "DELETE /api/registrations/<id>",
    ]})


@app.get("/api/events")
def list_events():
    try:
        result = supabase.table("events").select("*").execute()
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


@app.get("/api/events/<event_id>")
def get_event(event_id):
    if not valid_uuid(event_id):
        return jsonify({"error": "event id must be a valid UUID"}), 400
    try:
        result = supabase.table("events").select("*").eq("id", event_id).limit(1).execute()
        if not result.data:
            return jsonify({"error": "Event not found"}), 404
        return jsonify(result.data[0])
    except APIError as error:
        return database_error(error)


@app.post("/api/registrations")
def create_registration():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400

    user_id = valid_uuid(payload.get("user_id"))
    event_id = valid_uuid(payload.get("event_id"))
    if not user_id or not event_id:
        return jsonify({"error": "user_id and event_id must be valid UUIDs"}), 400

    try:
        # The SQL function takes a row lock on the event before checking capacity.
        result = supabase.rpc("register_for_event", {
            "p_user_id": user_id,
            "p_event_id": event_id,
        }).execute()
        registration = result.data[0] if isinstance(result.data, list) else result.data
        return jsonify(registration), 201
    except APIError as error:
        # A unique constraint on (user_id, event_id) can enforce one registration per user.
        if getattr(error, "code", None) == "23505":
            return jsonify({"error": "User is already registered for this event"}), 409
        if getattr(error, "code", None) == "23503":
            return jsonify({"error": "The selected user or event does not exist"}), 400
        if getattr(error, "code", None) in {"P0001", "P0002"}:
            status_code = 404 if getattr(error, "code", None) == "P0002" else 409
            return jsonify({"error": error.message}), status_code
        return database_error(error)


@app.get("/api/me/registrations")
def list_user_registrations():
    user_id = valid_uuid(request.args.get("user_id"))
    if not user_id:
        return jsonify({"error": "A valid user_id query parameter is required"}), 400
    try:
        result = (
            supabase.table("registrations")
            .select("*, events(*)")
            .eq("user_id", user_id)
            .execute()
        )
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


@app.get("/api/events/<event_id>/registrations")
def list_event_registrations(event_id):
    if not valid_uuid(event_id):
        return jsonify({"error": "event id must be a valid UUID"}), 400
    try:
        result = (
            supabase.table("registrations")
            .select("*, users(*)")
            .eq("event_id", event_id)
            .execute()
        )
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


@app.get("/api/events/<event_id>/registration-count")
def count_event_registrations(event_id):
    if not valid_uuid(event_id):
        return jsonify({"error": "event id must be a valid UUID"}), 400
    try:
        result = (
            supabase.table("registrations")
            .select("id", count="exact")
            .eq("event_id", event_id)
            .execute()
        )
        return jsonify({"count": result.count or 0})
    except APIError as error:
        return database_error(error)


@app.post("/api/events")
def create_event():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400
    organizer_id = valid_uuid(payload.get("organizer_id"))
    title = payload.get("title")
    try:
        capacity = int(payload.get("capacity"))
    except (TypeError, ValueError):
        capacity = 0
    if not organizer_id:
        return jsonify({"error": "A valid organizer_id is required"}), 400
    if not isinstance(title, str) or not title.strip():
        return jsonify({"error": "Event title is required"}), 400
    if capacity < 1:
        return jsonify({"error": "Capacity must be a positive integer"}), 400
    payload = {
        "organizer_id": organizer_id,
        "title": title.strip(),
        "capacity": capacity,
        "status": "Open",
    }
    try:
        result = supabase.table("events").insert(payload).select("*").execute()
        return jsonify(result.data[0]), 201
    except APIError as error:
        return database_error(error)


@app.patch("/api/events/<event_id>")
def update_event(event_id):
    if not valid_uuid(event_id):
        return jsonify({"error": "event id must be a valid UUID"}), 400
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload:
        return jsonify({"error": "Request body must be a non-empty JSON object"}), 400
    updates = {}
    if "title" in payload:
        if not isinstance(payload["title"], str) or not payload["title"].strip():
            return jsonify({"error": "Event title cannot be empty"}), 400
        updates["title"] = payload["title"].strip()
    if "capacity" in payload:
        try:
            capacity = int(payload["capacity"])
        except (TypeError, ValueError):
            capacity = 0
        if capacity < 1:
            return jsonify({"error": "Capacity must be a positive integer"}), 400
        updates["capacity"] = capacity
    if "status" in payload:
        status = str(payload["status"]).strip().title()
        if status not in {"Open", "Closed", "Full", "Completed"}:
            return jsonify({"error": "Status must be Open, Closed, Full, or Completed"}), 400
        updates["status"] = status
    if not updates:
        return jsonify({"error": "No supported event fields were provided"}), 400
    try:
        if "capacity" in updates:
            registrations = (
                supabase.table("registrations")
                .select("id", count="exact")
                .eq("event_id", event_id)
                .execute()
            )
            if (registrations.count or 0) > updates["capacity"]:
                return jsonify({"error": "Capacity cannot be lower than the current registration count"}), 409
        result = supabase.table("events").update(updates).eq("id", event_id).select("*").execute()
        if not result.data:
            return jsonify({"error": "Event not found"}), 404
        return jsonify(result.data[0])
    except APIError as error:
        return database_error(error)


@app.delete("/api/events/<event_id>")
def delete_event(event_id):
    if not valid_uuid(event_id):
        return jsonify({"error": "event id must be a valid UUID"}), 400
    try:
        # Delete child rows first for schemas without ON DELETE CASCADE.
        supabase.table("registrations").delete().eq("event_id", event_id).execute()
        result = supabase.table("events").delete().eq("id", event_id).select("id").execute()
        if not result.data:
            return jsonify({"error": "Event not found"}), 404
        return jsonify({"deleted": True})
    except APIError as error:
        return database_error(error)


@app.delete("/api/registrations/<registration_id>")
def delete_registration(registration_id):
    if not valid_uuid(registration_id):
        return jsonify({"error": "registration id must be a valid UUID"}), 400
    try:
        supabase.rpc("cancel_registration", {"p_registration_id": registration_id}).execute()
        return jsonify({"deleted": True})
    except APIError as error:
        if getattr(error, "code", None) == "P0002":
            return jsonify({"error": "Registration not found"}), 404
        return database_error(error)


if __name__ == "__main__":
    app.run(debug=True)
