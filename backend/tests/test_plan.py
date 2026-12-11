import logging
from fastapi.testclient import TestClient
from google.genai.errors import ClientError

from main import (
    PlanComponent,
    PlanResponse,
    PlanSection,
    PlanVariant,
    create_app,
)


def sample_skeleton():
    return {
        "blockCount": 6,
        "blocks": [
            {"id": "blk-0", "type": "header", "order": 0},
            {
                "id": "blk-1",
                "type": "nav",
                "order": 1,
                "linkCount": 2,
                "links": [
                    {"id": "mw-0", "label": "Home"},
                    {"id": "mw-1", "label": "Services"},
                ],
            },
            {"id": "blk-2", "type": "heading", "order": 2, "level": 1, "text": "Welcome " + ("H" * 70)},
            {"id": "blk-3", "type": "notice", "order": 3, "charCount": 42},
            {"id": "blk-4", "type": "table", "order": 4, "headers": ["No", "Date"], "rowCount": 3},
            {
                "id": "blk-5",
                "type": "form",
                "order": 5,
                "fieldCount": 1,
                "fields": [
                    {"id": "mw-2", "tag": "input", "type": "text", "label": "Name", "required": True}
                ],
            },
        ],
    }


def valid_plan_response():
    return PlanResponse(
        sections=[
            PlanSection(component=PlanComponent.topbar, blockIds=["blk-0", "blk-1"], variant=PlanVariant.compact),
            PlanSection(component=PlanComponent.hero, blockIds=["blk-2"], variant=PlanVariant.wide),
            PlanSection(component=PlanComponent.noticeStrip, blockIds=["blk-3"]),
            PlanSection(component=PlanComponent.dataTable, blockIds=["blk-4"]),
            PlanSection(component=PlanComponent.formCard, blockIds=["blk-5"]),
        ]
    )


def test_plan_success_redacts_and_caches():
    calls: list[dict[str, object]] = []

    def fake_plan(skeleton: dict[str, object]) -> PlanResponse:
        calls.append(skeleton)
        return valid_plan_response()

    client = TestClient(create_app(plan_generator=fake_plan))
    payload = sample_skeleton()

    res1 = client.post("/plan", json=payload)
    assert res1.status_code == 200
    assert res1.json()["sections"][0] == {
        "component": "topbar",
        "blockIds": ["blk-0", "blk-1"],
        "variant": "compact",
        "placement": None,
    }
    assert "title" not in calls[0]
    assert calls[0]["blocks"][2]["text"] == ("Welcome " + ("H" * 70))[:60]

    # Second identical request hits cache
    res2 = client.post("/plan", json=payload)
    assert res2.status_code == 200
    assert res2.json() == res1.json()
    assert len(calls) == 1


def test_plan_skips_heading_text_with_digits_or_at_and_rejects_title():
    calls: list[dict[str, object]] = []

    def fake_plan(skeleton: dict[str, object]) -> PlanResponse:
        calls.append(skeleton)
        return valid_plan_response()

    client = TestClient(create_app(plan_generator=fake_plan))
    payload = sample_skeleton()
    payload["blocks"][2]["text"] = "Contact a@b.com or ref 98765"

    res = client.post("/plan", json=payload)
    assert res.status_code == 200
    assert "text" not in calls[0]["blocks"][2]

    with_title = sample_skeleton()
    with_title["title"] = "Should be rejected"
    assert client.post("/plan", json=with_title).status_code == 422


def test_plan_rejects_unknown_ids_and_duplicates():
    payload = sample_skeleton()

    unknown_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.hero, blockIds=["blk-999"])]
            )
        )
    )
    assert unknown_client.post("/plan", json=payload).status_code == 502

    dup_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[
                    PlanSection(component=PlanComponent.hero, blockIds=["blk-2"]),
                    PlanSection(component=PlanComponent.content, blockIds=["blk-2"]),
                ]
            )
        )
    )
    dup_res = dup_client.post("/plan", json=payload)
    assert dup_res.status_code == 200
    assert dup_res.json() == {
        "sections": [{"component": "hero", "blockIds": ["blk-2"], "variant": None, "placement": None}],
        "template": "single",
        "density": "comfortable",
        "primaryLinkIds": None,
    }


def test_plan_rejects_wrong_component_for_block_type():
    payload = sample_skeleton()

    # dataTable on a form block
    bad_table = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.dataTable, blockIds=["blk-5"])]
            )
        )
    )
    assert bad_table.post("/plan", json=payload).status_code == 502

    # cardGrid on a notice block
    bad_grid = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.cardGrid, blockIds=["blk-3"])]
            )
        )
    )
    assert bad_grid.post("/plan", json=payload).status_code == 502


def test_plan_rejects_extra_fields_on_request_and_output():
    client = TestClient(create_app(plan_generator=lambda _: valid_plan_response()))

    bad_req = sample_skeleton()
    bad_req["url"] = "https://example.com"
    assert client.post("/plan", json=bad_req).status_code == 422

    bad_output_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse.model_validate(
                {
                    "sections": [
                        {
                            "component": "hero",
                            "blockIds": ["blk-2"],
                            "extraText": "Model must not write text",
                        }
                    ]
                }
            )
        )
    )
    assert bad_output_client.post("/plan", json=sample_skeleton()).status_code == 502


def test_plan_rejects_oversized_input():
    client = TestClient(create_app(plan_generator=lambda _: valid_plan_response()))
    blocks = [{"id": f"blk-{i}", "type": "text", "order": i, "charCount": 10} for i in range(81)]
    res = client.post("/plan", json={"blockCount": 81, "blocks": blocks})
    assert res.status_code == 422


def test_plan_502_logs_rule_model_duration_without_skeleton_text(caplog):
    caplog.set_level(logging.WARNING, logger="morphweb")
    payload = sample_skeleton()

    bad_table = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.dataTable, blockIds=["blk-5"])]
            )
        )
    )
    res = bad_table.post("/plan", json=payload)
    assert res.status_code == 502

    log_text = "\n".join(r.getMessage() for r in caplog.records)
    assert "plan_502" in log_text
    assert "model=" in log_text
    assert "duration_ms=" in log_text
    assert "exc=PlanValidationError" in log_text
    assert "rule=component_type_mismatch" in log_text
    assert "component=dataTable" in log_text
    assert "block_id=blk-5" in log_text
    assert "Welcome" not in log_text
    assert "Services" not in log_text
    assert "Home" not in log_text
    assert "Name" not in log_text


def test_plan_502_logs_client_error_code_status_and_safe_message(caplog):
    caplog.set_level(logging.WARNING, logger="morphweb")
    payload = sample_skeleton()

    def raise_quota(_):
        raise ClientError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for schema generation " + ("x" * 200),
                }
            },
        )

    client = TestClient(create_app(plan_generator=raise_quota))
    assert client.post("/plan", json=payload).status_code == 502

    line1 = caplog.records[-1].getMessage()
    assert "plan_502" in line1
    assert "exc=ClientError" in line1
    assert "code=429" in line1
    assert "status=RESOURCE_EXHAUSTED" in line1
    assert "msg=Quota exceeded for schema generation" in line1
    assert len(line1.split("msg=", 1)[1]) <= 150

    # If the error message echoes request text, omit msg=
    caplog.clear()

    def raise_with_echo(_):
        raise ClientError(
            400,
            {
                "error": {
                    "code": 400,
                    "status": "INVALID_ARGUMENT",
                    "message": "Invalid field near Services",
                }
            },
        )

    client2 = TestClient(create_app(plan_generator=raise_with_echo))
    assert client2.post("/plan", json=payload).status_code == 502

    line2 = caplog.records[-1].getMessage()
    assert "code=400" in line2
    assert "status=INVALID_ARGUMENT" in line2
    assert "msg=" not in line2
    assert "Services" not in line2


def _has_key_recursive(obj: object, target: str) -> bool:
    if isinstance(obj, dict):
        if target in obj:
            return True
        return any(_has_key_recursive(v, target) for v in obj.values())
    if isinstance(obj, list):
        return any(_has_key_recursive(item, target) for item in obj)
    return False


def test_gemini_plan_schema_has_no_additional_properties_and_strict_parsing_rejects_extra(monkeypatch):
    import main

    captured_configs: list[object] = []

    class FakeModels:
        def generate_content(self, *, model, contents, config):
            captured_configs.append(config)
            return type(
                "Resp",
                (),
                {
                    "parsed": None,
                    "text": '{"sections":[{"component":"hero","blockIds":["blk-2"],"unknownField":"x"}]}',
                },
            )()

    class FakeClient:
        def __init__(self, api_key: str):
            self.models = FakeModels()

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(main.genai, "Client", FakeClient)

    client = TestClient(create_app())
    res = client.post("/plan", json=sample_skeleton())
    assert res.status_code == 502

    assert len(captured_configs) == 1
    cfg = captured_configs[0]
    assert cfg.response_mime_type == "application/json"
    assert cfg.response_schema is None
    assert cfg.response_json_schema is not None
    assert not _has_key_recursive(cfg.response_json_schema, "additionalProperties")
    assert not _has_key_recursive(cfg.response_json_schema, "additional_properties")
    assert not _has_key_recursive(main.LayoutResponse.model_json_schema(), "additionalProperties")


def test_plan_allows_heading_leading_card_grid_and_rejects_heading_alone_in_datatable():
    payload = sample_skeleton()
    payload["blocks"].append(
        {
            "id": "blk-6",
            "type": "list",
            "order": 6,
            "itemCount": 1,
            "links": [{"id": "mw-3", "label": "Water"}],
        }
    )
    payload["blockCount"] = 7

    # Heading leading a cardGrid is accepted
    ok_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.cardGrid, blockIds=["blk-2", "blk-6"])]
            )
        )
    )
    ok_res = ok_client.post("/plan", json=payload)
    assert ok_res.status_code == 200
    assert ok_res.json()["sections"][0]["blockIds"] == ["blk-2", "blk-6"]

    # Heading alone in a dataTable is rejected with 502
    bad_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[PlanSection(component=PlanComponent.dataTable, blockIds=["blk-2"])]
            )
        )
    )
    assert bad_client.post("/plan", json=payload).status_code == 502


def test_plan_repairs_bad_sections_and_logs_counts_without_text(caplog):
    caplog.set_level(logging.WARNING, logger="morphweb")
    payload = sample_skeleton()

    repaired_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                sections=[
                    PlanSection(component=PlanComponent.dataTable, blockIds=["blk-5"]),  # bad
                    PlanSection(component=PlanComponent.hero, blockIds=["blk-2"]),  # good
                    PlanSection(component=PlanComponent.formCard, blockIds=["blk-5", "blk-999"]),  # partial
                ]
            )
        )
    )
    res = repaired_client.post("/plan", json=payload)
    assert res.status_code == 200
    assert res.json() == {
        "template": "single",
        "density": "comfortable",
        "primaryLinkIds": None,
        "sections": [
            {"component": "hero", "blockIds": ["blk-2"], "variant": None, "placement": None},
            {"component": "formCard", "blockIds": ["blk-5"], "variant": None, "placement": None},
        ],
    }

    log_text = "\n".join(r.getMessage() for r in caplog.records)
    assert "plan_repair" in log_text
    assert "dropped_sections=1" in log_text
    assert "dropped_blocks=2" in log_text
    assert "component_type_mismatch" in log_text
    assert "unknown_id" in log_text
    assert "Welcome" not in log_text


def test_plan_supports_template_placement_density_and_primary_links(monkeypatch):
    import main
    from main import PlanDensity, PlanPlacement, PlanTemplate

    payload = sample_skeleton()
    plan_resp = PlanResponse(
        template=PlanTemplate.withSidebar,
        density=PlanDensity.compact,
        primaryLinkIds=["mw-0", "mw-999", "mw-1", "mw-0"],
        sections=[
            PlanSection(
                component=PlanComponent.topbar,
                blockIds=["blk-0", "blk-1"],
                placement=PlanPlacement.main,
            ),
            PlanSection(
                component=PlanComponent.hero,
                blockIds=["blk-2"],
                placement=PlanPlacement.main,
            ),
            PlanSection(
                component=PlanComponent.dataTable,
                blockIds=["blk-4"],
                placement=PlanPlacement.side,
            ),
        ],
    )

    client = TestClient(create_app(plan_generator=lambda _: plan_resp))
    res = client.post("/plan", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["template"] == "withSidebar"
    assert body["density"] == "compact"
    assert body["primaryLinkIds"] == ["mw-0", "mw-1"]
    assert body["sections"][2]["placement"] == "side"

    # Side placement is repaired to main when template is not withSidebar
    single_resp = PlanResponse(
        template=PlanTemplate.dashboard,
        sections=[
            PlanSection(component=PlanComponent.hero, blockIds=["blk-2"], placement=PlanPlacement.side)
        ],
    )
    single_client = TestClient(create_app(plan_generator=lambda _: single_resp))
    single_res = single_client.post("/plan", json=payload)
    assert single_res.status_code == 200
    assert single_res.json()["sections"][0]["placement"] == "main"
    assert not _has_key_recursive(main.GeminiPlanResponse.model_json_schema(), "additionalProperties")


def test_plan_repairs_swapped_text_blocks_preserving_placement(caplog):
    from main import PlanPlacement, PlanTemplate

    caplog.set_level(logging.WARNING, logger="morphweb")
    payload = {
        "blockCount": 3,
        "blocks": [
            {"id": "blk-3", "type": "heading", "order": 0, "level": 2, "text": "Welcome"},
            {"id": "blk-4", "type": "text", "order": 1, "charCount": 120},
            {"id": "blk-5", "type": "text", "order": 2, "charCount": 80},
        ],
    }

    swapped_client = TestClient(
        create_app(
            plan_generator=lambda _: PlanResponse(
                template=PlanTemplate.withSidebar,
                sections=[
                    PlanSection(component=PlanComponent.hero, blockIds=["blk-3"], placement=PlanPlacement.main),
                    PlanSection(component=PlanComponent.content, blockIds=["blk-5"], placement=PlanPlacement.main),
                    PlanSection(component=PlanComponent.content, blockIds=["blk-4"], placement=PlanPlacement.side),
                ],
            )
        )
    )

    res = swapped_client.post("/plan", json=payload)
    assert res.status_code == 200
    sections = res.json()["sections"]
    assert sections[1] == {"component": "content", "blockIds": ["blk-4"], "variant": None, "placement": "main"}
    assert sections[2] == {"component": "content", "blockIds": ["blk-5"], "variant": None, "placement": "side"}
    assert "text_order_repaired" in "\n".join(r.getMessage() for r in caplog.records)
