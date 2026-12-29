import os
from uuid import UUID

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv()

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
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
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
        event_result = supabase.table("events").select("id,capacity").eq("id", event_id).limit(1).execute()
        if not event_result.data:
            return jsonify({"error": "Event not found"}), 404

        event = event_result.data[0]
        registrations_result = (
            supabase.table("registrations")
            .select("id", count="exact")
            .eq("event_id", event_id)
            .execute()
        )
        capacity = event.get("capacity")
        if capacity is not None and registrations_result.count is not None and registrations_result.count >= capacity:
            return jsonify({"error": "Event is full"}), 409

        result = supabase.table("registrations").insert({
            "user_id": user_id,
            "event_id": event_id,
        }).execute()
        return jsonify(result.data[0]), 201
    except APIError as error:
        # A unique constraint on (user_id, event_id) can enforce one registration per user.
        if getattr(error, "code", None) == "23505":
            return jsonify({"error": "User is already registered for this event"}), 409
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
            .select("*, users(id,email,role)")
            .eq("event_id", event_id)
            .execute()
        )
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


if __name__ == "__main__":
    app.run(debug=True)
