from fastapi.testclient import TestClient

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
    assert dup_client.post("/plan", json=payload).status_code == 502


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
