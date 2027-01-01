"""Offline API workflow checks using an in-memory Supabase double."""
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase, main
from uuid import uuid4

from postgrest import APIError

import app as api


class Query:
    def __init__(self, db, table):
        self.db = db
        self.table_name = table
        self.action = "select"
        self.payload = None
        self.filters = {}

    def select(self, *_args, **_kwargs):
        return self

    def insert(self, payload):
        self.action, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.action, self.payload = "update", payload
        return self

    def delete(self):
        self.action = "delete"
        return self

    def eq(self, field, value):
        self.filters[field] = value
        return self

    def limit(self, _limit):
        return self

    def execute(self):
        rows = self.db.tables[self.table_name]
        matching = [row for row in rows if all(row.get(k) == v for k, v in self.filters.items())]
        if self.action == "insert":
            payloads = self.payload if isinstance(self.payload, list) else [self.payload]
            inserted = []
            for payload in payloads:
                row = {"id": str(uuid4()), **payload}
                rows.append(row)
                inserted.append(deepcopy(row))
            return SimpleNamespace(data=inserted, count=len(inserted))
        if self.action == "update":
            for row in matching:
                row.update(self.payload)
            return SimpleNamespace(data=deepcopy(matching), count=len(matching))
        if self.action == "delete":
            for row in matching:
                rows.remove(row)
            return SimpleNamespace(data=deepcopy(matching), count=len(matching))
        if self.table_name == "registrations":
            matching = [
                {**row, "users": deepcopy(self.db.users.get(row["user_id"]))}
                for row in matching
            ]
        return SimpleNamespace(data=deepcopy(matching), count=len(matching))


class FakeSupabase:
    def __init__(self):
        self.tables = {"events": [], "registrations": []}
        self.users = {
            "00000000-0000-0000-0000-000000000001": {
                "id": "00000000-0000-0000-0000-000000000001",
                "name": "Student One",
                "email": "student1@example.test",
            },
            "00000000-0000-0000-0000-000000000002": {
                "id": "00000000-0000-0000-0000-000000000002",
                "name": "Student Two",
                "email": "student2@example.test",
            },
        }

    def table(self, name):
        return Query(self, name)

    def rpc(self, name, params):
        if name == "cancel_registration":
            def cancel():
                registration_id = params["p_registration_id"]
                row = next((r for r in self.tables["registrations"] if r["id"] == registration_id), None)
                if row is None:
                    raise APIError({"code": "P0002", "message": "Registration not found", "details": "", "hint": ""})
                self.tables["registrations"].remove(row)
                event = next(e for e in self.tables["events"] if e["id"] == row["event_id"])
                count = sum(r["event_id"] == event["id"] for r in self.tables["registrations"])
                if str(event.get("status", "Open")).lower() == "full" and count < event.get("capacity", float("inf")):
                    event["status"] = "Open"
                return SimpleNamespace(data=True)

            return SimpleNamespace(execute=cancel)
        if name != "register_for_event":
            raise AssertionError(f"Unexpected RPC: {name}")

        def execute():
            event_id, user_id = params["p_event_id"], params["p_user_id"]
            event = next((row for row in self.tables["events"] if row["id"] == event_id), None)
            if event is None:
                raise APIError({"code": "P0002", "message": "Event not found", "details": "", "hint": ""})
            if str(event.get("status", "Open")).lower() in {"closed", "completed"}:
                raise APIError({"code": "P0001", "message": "Event is closed", "details": "", "hint": ""})
            if any(row["user_id"] == user_id and row["event_id"] == event_id for row in self.tables["registrations"]):
                raise APIError({"code": "23505", "message": "duplicate", "details": "", "hint": ""})
            if event.get("capacity") is not None and sum(row["event_id"] == event_id for row in self.tables["registrations"]) >= event["capacity"]:
                raise APIError({"code": "P0001", "message": "Event is full", "details": "", "hint": ""})
            row = {"id": str(uuid4()), "event_id": event_id, "user_id": user_id}
            self.tables["registrations"].append(row)
            if event.get("capacity") is not None and sum(r["event_id"] == event_id for r in self.tables["registrations"]) >= event["capacity"]:
                event["status"] = "Full"
            return SimpleNamespace(data=deepcopy(row))

        return SimpleNamespace(execute=execute)


class WorkflowTests(TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.original = api.supabase
        api.supabase = self.db
        api.app.config.update(TESTING=True)
        self.client = api.app.test_client()
        self.user_one = "00000000-0000-0000-0000-000000000001"
        self.user_two = "00000000-0000-0000-0000-000000000002"

    def tearDown(self):
        api.supabase = self.original

    def test_event_and_registration_workflows(self):
        created = self.client.post("/api/events", json={
            "organizer_id": self.user_one, "title": "Workflow event", "capacity": 1,
        })
        self.assertEqual(created.status_code, 201)
        event_id = created.json["id"]
        self.assertEqual(len(self.client.get("/api/events").json), 1)
        self.assertEqual(self.client.get(f"/api/events/{event_id}").json["title"], "Workflow event")

        updated = self.client.patch(f"/api/events/{event_id}", json={"title": "Updated event"})
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json["title"], "Updated event")

        first = self.client.post("/api/registrations", json={"user_id": self.user_one, "event_id": event_id})
        self.assertEqual(first.status_code, 201)
        registration_id = first.json["id"]
        self.assertEqual(self.client.post("/api/registrations", json={"user_id": self.user_one, "event_id": event_id}).status_code, 409)
        self.assertEqual(self.client.post("/api/registrations", json={"user_id": self.user_two, "event_id": event_id}).status_code, 409)
        self.assertEqual(self.client.get(f"/api/events/{event_id}/registration-count").json["count"], 1)
        self.assertEqual(len(self.client.get(f"/api/me/registrations?user_id={self.user_one}").json), 1)
        roster = self.client.get(f"/api/events/{event_id}/registrations").json
        self.assertEqual(roster[0]["users"]["name"], "Student One")

        self.assertEqual(self.client.patch(f"/api/events/{event_id}", json={"status": "Full"}).status_code, 200)
        self.assertEqual(self.client.delete(f"/api/registrations/{registration_id}").status_code, 200)
        self.assertEqual(self.client.get(f"/api/events/{event_id}/registration-count").json["count"], 0)
        self.assertEqual(self.client.get(f"/api/events/{event_id}").json["status"], "Open")
        second = self.client.post("/api/registrations", json={"user_id": self.user_two, "event_id": event_id})
        self.assertEqual(second.status_code, 201)

        self.assertEqual(self.client.patch(f"/api/events/{event_id}", json={"status": "Closed"}).status_code, 200)
        third_user = "00000000-0000-0000-0000-000000000003"
        self.assertEqual(self.client.post("/api/registrations", json={"user_id": third_user, "event_id": event_id}).status_code, 409)
        self.assertEqual(self.client.delete(f"/api/events/{event_id}").status_code, 200)
        self.assertEqual(self.client.get("/api/events").json, [])
        self.assertEqual(self.db.tables["registrations"], [])

    def test_cors_preflight_allows_frontend_mutations(self):
        response = self.client.options("/api/events", headers={
            "Origin": "https://campusconnect.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        })
        self.assertIn(response.status_code, {200, 204})
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")
        self.assertIn("PATCH", response.headers["Access-Control-Allow-Methods"])
        self.assertIn("DELETE", response.headers["Access-Control-Allow-Methods"])
        self.assertIn("Content-Type", response.headers["Access-Control-Allow-Headers"])


if __name__ == "__main__":
    main()
