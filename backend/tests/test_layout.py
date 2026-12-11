import logging
from fastapi.testclient import TestClient
from google.genai.errors import ClientError

from main import LayoutField, LayoutResponse, LayoutSection, create_app, sanitize_label


def test_sanitize_label_redacts_emails_digits_and_truncates():
    raw = "Contact alice.smith@example.com or call 9876543210 " + ("x" * 200)
    cleaned = sanitize_label(raw)
    assert "alice.smith@example.com" not in cleaned
    assert "9876543210" not in cleaned
    assert "[email]" in cleaned
    assert "[number]" in cleaned
    assert len(cleaned) <= 120


def test_layout_success_and_no_cors_headers():
    captured: list[list[dict[str, object]]] = []

    def fake_gemini(fields: list[dict[str, object]]) -> LayoutResponse:
        captured.append(fields)
        return LayoutResponse(
            heading="Student Registration",
            sections=[
                LayoutSection(
                    title="Details",
                    fields=[
                        LayoutField(id="mw-0", label="Full Name"),
                        LayoutField(id="mw-1", label="Register"),
                    ],
                )
            ],
        )

    client = TestClient(create_app(fake_gemini))
    res = client.post(
        "/layout",
        headers={"Origin": "http://example.com"},
        json={
            "fields": [
                {
                    "id": "mw-0",
                    "tag": "input",
                    "type": "text",
                    "label": "Email test@example.com ID 12345678",
                    "required": True,
                },
                {
                    "id": "mw-1",
                    "tag": "input",
                    "type": "submit",
                    "label": "Register",
                    "required": False,
                },
            ]
        },
    )

    assert res.status_code == 200
    assert "access-control-allow-origin" not in res.headers
    assert res.json() == {
        "heading": "Student Registration",
        "sections": [
            {
                "title": "Details",
                "fields": [
                    {"id": "mw-0", "label": "Full Name"},
                    {"id": "mw-1", "label": "Register"},
                ],
            }
        ],
    }
    assert captured[0][0]["label"] == "Email [email] ID [number]"


def test_layout_rejects_extra_forbidden_fields():
    client = TestClient(create_app(lambda _: LayoutResponse(heading="x", sections=[])))
    res = client.post(
        "/layout",
        json={
            "title": "Should not be allowed",
            "fields": [
                {
                    "id": "mw-0",
                    "tag": "input",
                    "type": "text",
                    "label": "Name",
                    "required": False,
                    "value": "secret",
                }
            ],
        },
    )
    assert res.status_code == 422


def test_layout_rejects_too_many_fields():
    client = TestClient(create_app(lambda _: LayoutResponse(heading="x", sections=[])))
    fields = [
        {"id": f"mw-{i}", "tag": "input", "type": "text", "label": "F", "required": False}
        for i in range(51)
    ]
    res = client.post("/layout", json={"fields": fields})
    assert res.status_code == 422


def test_layout_rejects_missing_duplicate_or_unknown_ids():
    payload = {
        "fields": [
            {"id": "mw-0", "tag": "input", "type": "text", "label": "A", "required": False},
            {"id": "mw-1", "tag": "input", "type": "text", "label": "B", "required": False},
        ]
    }

    missing_client = TestClient(
        create_app(
            lambda _: LayoutResponse(
                heading="H",
                sections=[LayoutSection(title="S", fields=[LayoutField(id="mw-0", label="A")])],
            )
        )
    )
    assert missing_client.post("/layout", json=payload).status_code == 502

    dup_client = TestClient(
        create_app(
            lambda _: LayoutResponse(
                heading="H",
                sections=[
                    LayoutSection(
                        title="S",
                        fields=[
                            LayoutField(id="mw-0", label="A"),
                            LayoutField(id="mw-0", label="A2"),
                        ],
                    )
                ],
            )
        )
    )
    assert dup_client.post("/layout", json=payload).status_code == 502

    unknown_client = TestClient(
        create_app(
            lambda _: LayoutResponse(
                heading="H",
                sections=[
                    LayoutSection(
                        title="S",
                        fields=[
                            LayoutField(id="mw-0", label="A"),
                            LayoutField(id="mw-99", label="X"),
                        ],
                    )
                ],
            )
        )
    )
    assert unknown_client.post("/layout", json=payload).status_code == 502


def test_layout_502_logs_client_error(caplog):
    caplog.set_level(logging.WARNING, logger="morphweb")

    def raise_err(_):
        raise ClientError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Rate limit exceeded",
                }
            },
        )

    client = TestClient(create_app(generator=raise_err))
    res = client.post(
        "/layout",
        json={"fields": [{"id": "mw-0", "tag": "input", "type": "text", "label": "Full Name", "required": True}]},
    )
    assert res.status_code == 502
    line = caplog.records[-1].getMessage()
    assert "layout_502" in line
    assert "code=429" in line
    assert "status=RESOURCE_EXHAUSTED" in line
    assert "msg=Rate limit exceeded" in line
    assert "Full Name" not in line
