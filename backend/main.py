import hashlib
import json
import logging
import os
import re
import time
from enum import Enum
from pathlib import Path
from typing import Callable

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from google import genai
from google.genai import types
from google.genai.errors import ClientError
from pydantic import BaseModel, ConfigDict, Field, ValidationError

load_dotenv(Path(__file__).resolve().parent / ".env")
logger = logging.getLogger("morphweb")

MAX_FIELDS = 50
MAX_LABEL_LENGTH = 120
MAX_BLOCKS = 80
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
LONG_DIGITS_RE = re.compile(r"\d{5,}")


class FieldInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    tag: str = Field(min_length=1, max_length=16)
    type: str = Field(max_length=32)
    label: str = Field(max_length=500)
    required: bool


class LayoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    fields: list[FieldInput] = Field(min_length=1, max_length=MAX_FIELDS)


class LayoutField(BaseModel):
    id: str
    label: str


class LayoutSection(BaseModel):
    title: str
    fields: list[LayoutField]


class LayoutResponse(BaseModel):
    heading: str
    sections: list[LayoutSection]


class BlockType(str, Enum):
    header = "header"
    nav = "nav"
    heading = "heading"
    text = "text"
    list = "list"
    table = "table"
    notice = "notice"
    form = "form"
    footer = "footer"
    unknown = "unknown"


class SkeletonLinkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    label: str = Field(max_length=120)


class SkeletonFieldInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    tag: str = Field(min_length=1, max_length=16)
    type: str = Field(max_length=32)
    label: str = Field(max_length=120)
    required: bool


class SkeletonBlockInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    type: BlockType
    order: int = Field(ge=0)
    level: int | None = Field(default=None, ge=1, le=6)
    text: str | None = Field(default=None, max_length=200)
    linkCount: int | None = Field(default=None, ge=0)
    links: list[SkeletonLinkInput] | None = Field(default=None, max_length=80)
    itemCount: int | None = Field(default=None, ge=0)
    headers: list[str] | None = Field(default=None, max_length=40)
    rowCount: int | None = Field(default=None, ge=0)
    charCount: int | None = Field(default=None, ge=0)
    fieldCount: int | None = Field(default=None, ge=0)
    fields: list[SkeletonFieldInput] | None = Field(default=None, max_length=MAX_FIELDS)
    children: list["SkeletonBlockInput"] | None = Field(default=None, max_length=40)


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    blockCount: int = Field(ge=0, le=MAX_BLOCKS)
    blocks: list[SkeletonBlockInput] = Field(min_length=1, max_length=MAX_BLOCKS)


class PlanComponent(str, Enum):
    topbar = "topbar"
    hero = "hero"
    noticeStrip = "noticeStrip"
    cardGrid = "cardGrid"
    content = "content"
    dataTable = "dataTable"
    formCard = "formCard"
    accordion = "accordion"
    footer = "footer"


class PlanVariant(str, Enum):
    compact = "compact"
    wide = "wide"
    cols_2 = "cols-2"
    cols_3 = "cols-3"
    cols_4 = "cols-4"


class PlanTemplate(str, Enum):
    single = "single"
    withSidebar = "withSidebar"
    dashboard = "dashboard"


class PlanPlacement(str, Enum):
    main = "main"
    side = "side"


class PlanDensity(str, Enum):
    comfortable = "comfortable"
    compact = "compact"


class GeminiPlanSection(BaseModel):
    component: PlanComponent
    blockIds: list[str]
    variant: PlanVariant | None = None
    placement: PlanPlacement | None = None


class GeminiPlanResponse(BaseModel):
    template: PlanTemplate | None = None
    density: PlanDensity | None = None
    primaryLinkIds: list[str] | None = None
    sections: list[GeminiPlanSection]


class PlanSection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    component: PlanComponent
    blockIds: list[str]
    variant: PlanVariant | None = None
    placement: PlanPlacement | None = None


class PlanResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    template: PlanTemplate | None = None
    density: PlanDensity | None = None
    primaryLinkIds: list[str] | None = None
    sections: list[PlanSection]


def sanitize_label(label: str, max_length: int = MAX_LABEL_LENGTH) -> str:
    redacted = EMAIL_RE.sub("[email]", label)
    redacted = LONG_DIGITS_RE.sub("[number]", redacted)
    return redacted[:max_length].strip()


def sanitize_skeleton_block(block: SkeletonBlockInput) -> dict[str, object]:
    out: dict[str, object] = {
        "id": block.id,
        "type": block.type.value,
        "order": block.order,
    }
    if block.level is not None:
        out["level"] = block.level
    if block.text is not None:
        if block.type == BlockType.heading and not re.search(r"\d{4,}|@", block.text):
            out["text"] = sanitize_label(block.text, 60)
        elif block.type != BlockType.heading:
            out["text"] = sanitize_label(block.text, 60)
    if block.linkCount is not None:
        out["linkCount"] = block.linkCount
    if block.links is not None:
        out["links"] = [{"id": l.id, "label": sanitize_label(l.label, 40)} for l in block.links]
    if block.itemCount is not None:
        out["itemCount"] = block.itemCount
    if block.headers is not None:
        out["headers"] = [sanitize_label(h, 40) for h in block.headers]
    if block.rowCount is not None:
        out["rowCount"] = block.rowCount
    if block.charCount is not None:
        out["charCount"] = block.charCount
    if block.fieldCount is not None:
        out["fieldCount"] = block.fieldCount
    if block.fields is not None:
        out["fields"] = [
            {
                "id": f.id,
                "tag": f.tag,
                "type": f.type,
                "label": sanitize_label(f.label, 40),
                "required": f.required,
            }
            for f in block.fields
        ]
    if block.children is not None:
        out["children"] = [sanitize_skeleton_block(c) for c in block.children]
    return out


def sanitize_skeleton(payload: PlanRequest) -> dict[str, object]:
    return {
        "blockCount": payload.blockCount,
        "blocks": [sanitize_skeleton_block(b) for b in payload.blocks],
    }


def collect_request_texts(value: object, out: set[str] | None = None) -> set[str]:
    if out is None:
        out = set()
    if isinstance(value, str):
        cleaned = value.strip()
        if len(cleaned) >= 3:
            out.add(cleaned.lower())
    elif isinstance(value, dict):
        for k, v in value.items():
            if k in {"text", "label", "headers"}:
                collect_request_texts(v, out)
            elif k in {"blocks", "links", "fields", "children"}:
                collect_request_texts(v, out)
    elif isinstance(value, list):
        for item in value:
            collect_request_texts(item, out)
    return out


def format_client_error(exc: ClientError, request_texts: set[str]) -> str:
    parts = [f"code={exc.code}", f"status={exc.status or 'unknown'}"]
    msg = (exc.message or "").replace("\r", " ").replace("\n", " ").strip()[:150]
    if msg:
        lower_msg = msg.lower()
        if not any(t in lower_msg for t in request_texts):
            parts.append(f"msg={msg}")
    return " ".join(parts)


def validate_layout(layout: LayoutResponse, expected_ids: list[str]) -> LayoutResponse:
    expected_set = set(expected_ids)
    seen: list[str] = []
    for section in layout.sections:
        for field in section.fields:
            if field.id not in expected_set:
                raise HTTPException(status_code=502, detail=f"Unknown field id from model: {field.id}")
            seen.append(field.id)

    if len(seen) != len(expected_ids) or len(set(seen)) != len(expected_ids):
        raise HTTPException(
            status_code=502,
            detail="Model response must include every input id exactly once.",
        )
    return layout


COMPONENT_BLOCK_RULES: dict[PlanComponent, set[BlockType]] = {
    PlanComponent.cardGrid: {BlockType.list, BlockType.nav},
    PlanComponent.dataTable: {BlockType.table},
    PlanComponent.formCard: {BlockType.form},
    PlanComponent.noticeStrip: {BlockType.notice},
}

HEADING_LEAD_COMPONENTS: set[PlanComponent] = {
    PlanComponent.cardGrid,
    PlanComponent.dataTable,
    PlanComponent.formCard,
    PlanComponent.content,
}


class PlanValidationError(Exception):
    def __init__(self, rule: str, **meta: str) -> None:
        super().__init__(rule)
        self.rule = rule
        self.meta = meta


def collect_link_ids(blocks: list[SkeletonBlockInput]) -> set[str]:
    ids: set[str] = set()
    for b in blocks:
        if b.links:
            for l in b.links:
                ids.add(l.id)
        if b.children:
            ids.update(collect_link_ids(b.children))
    return ids


def validate_plan(plan: PlanResponse, blocks: list[SkeletonBlockInput]) -> PlanResponse:
    block_types = {b.id: b.type for b in blocks}
    known_link_ids = collect_link_ids(blocks)
    used: set[str] = set()
    valid_sections: list[PlanSection] = []
    dropped_sections = 0
    dropped_blocks = 0
    rules_hit: list[str] = []
    first_meta: dict[str, str] = {}
    template = plan.template or PlanTemplate.single

    def record_drop(rule: str, **meta: str) -> None:
        nonlocal first_meta
        if rule not in rules_hit:
            rules_hit.append(rule)
        if not first_meta:
            first_meta = meta

    for section in plan.sections:
        allowed_types = COMPONENT_BLOCK_RULES.get(section.component)
        kept_ids: list[str] = []

        for idx, bid in enumerate(section.blockIds):
            if bid not in block_types:
                dropped_blocks += 1
                record_drop("unknown_id", block_id=bid, component=section.component.value)
                continue
            if bid in used:
                dropped_blocks += 1
                record_drop("duplicate_block", block_id=bid, component=section.component.value)
                continue

            btype = block_types[bid]
            is_leading_heading = (
                idx == 0
                and btype == BlockType.heading
                and section.component in HEADING_LEAD_COMPONENTS
            )
            if not is_leading_heading and allowed_types is not None and btype not in allowed_types:
                dropped_blocks += 1
                record_drop(
                    "component_type_mismatch",
                    component=section.component.value,
                    block_id=bid,
                    block_type=btype.value,
                )
                continue

            kept_ids.append(bid)

        # A heading alone cannot form a cardGrid, dataTable, or formCard
        if (
            kept_ids
            and section.component in {PlanComponent.cardGrid, PlanComponent.dataTable, PlanComponent.formCard}
            and all(block_types[bid] == BlockType.heading for bid in kept_ids)
        ):
            dropped_blocks += len(kept_ids)
            record_drop(
                "component_type_mismatch",
                component=section.component.value,
                block_id=kept_ids[0],
                block_type=BlockType.heading.value,
            )
            kept_ids = []

        if not kept_ids:
            dropped_sections += 1
            continue

        for bid in kept_ids:
            used.add(bid)
        placement = section.placement
        if placement == PlanPlacement.side and template != PlanTemplate.withSidebar:
            placement = PlanPlacement.main
        valid_sections.append(
            PlanSection(
                component=section.component,
                blockIds=kept_ids,
                variant=section.variant,
                placement=placement,
            )
        )

    valid_primary_links: list[str] | None = None
    if plan.primaryLinkIds is not None:
        seen_links: set[str] = set()
        kept_links: list[str] = []
        for lid in plan.primaryLinkIds:
            if lid in known_link_ids and lid not in seen_links and len(kept_links) < 3:
                seen_links.add(lid)
                kept_links.append(lid)
        valid_primary_links = kept_links

    if not valid_sections:
        raise PlanValidationError(rules_hit[0] if rules_hit else "empty_plan", **first_meta)

    # Enforce original relative order for text blocks while preserving section placement
    text_order = {b.id: idx for idx, b in enumerate(blocks) if b.type == BlockType.text}
    text_slots: list[tuple[int, int, str]] = []
    for s_idx, sec in enumerate(valid_sections):
        for b_idx, bid in enumerate(sec.blockIds):
            if bid in text_order:
                text_slots.append((s_idx, b_idx, bid))

    if len(text_slots) > 1:
        current_ids = [slot[2] for slot in text_slots]
        sorted_ids = sorted(current_ids, key=lambda bid: text_order[bid])
        if current_ids != sorted_ids:
            record_drop("text_order_repaired")
            for (s_idx, b_idx, _), new_id in zip(text_slots, sorted_ids):
                valid_sections[s_idx].blockIds[b_idx] = new_id

    if dropped_sections or dropped_blocks or "text_order_repaired" in rules_hit:
        logger.warning(
            "plan_repair dropped_sections=%d dropped_blocks=%d rules=[%s]",
            dropped_sections,
            dropped_blocks,
            ", ".join(rules_hit),
        )

    return PlanResponse(
        template=template,
        density=plan.density or PlanDensity.comfortable,
        primaryLinkIds=valid_primary_links,
        sections=valid_sections,
    )


def call_gemini(sanitized_fields: list[dict[str, object]]) -> LayoutResponse:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured.")
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    prompt = (
        "Organize these form controls into clear, user-friendly sections with concise labels. "
        "Keep every input id exactly as given and include each id once.\n"
        f"Fields: {sanitized_fields}"
    )

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=LayoutResponse,
        ),
    )

    if getattr(response, "parsed", None) is not None:
        return LayoutResponse.model_validate(response.parsed)
    if getattr(response, "text", None):
        return LayoutResponse.model_validate_json(response.text)
    raise HTTPException(status_code=502, detail="Empty response from Gemini.")


def call_gemini_plan(sanitized_skeleton: dict[str, object]) -> PlanResponse:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured.")
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    prompt = (
        "Arrange these page blocks into an ordered list of UI sections using only the given blockIds. "
        "Every block id may appear at most once, unknown ids are forbidden, and do not write any text.\n"
        "Layout guidance:\n"
        "- template: 'single' for linear pages, 'withSidebar' when the page has a main message plus quick links/contact info, 'dashboard' for card-led pages.\n"
        "- placement: 'main' or 'side' ('side' only when template is 'withSidebar'; put quick links and contact info in 'side').\n"
        "- Put urgent notices first as noticeStrip.\n"
        "- Keep text blocks in their original relative order (you may choose placement 'main' or 'side', but do not reorder text blocks).\n"
        "- primaryLinkIds: choose 1 to 3 of the most important existing link ids for prominent hero buttons.\n"
        "- density: 'comfortable' for light pages, 'compact' when there is lots of content.\n"
        "- cardGrid variant: 'cols-2', 'cols-3', or 'cols-4'.\n"
        "Compatibility rules:\n"
        "- topbar: header, nav\n"
        "- hero: heading, text\n"
        "- noticeStrip: notice only\n"
        "- cardGrid: list or nav (may be led by one heading as the FIRST blockId)\n"
        "- dataTable: table (may be led by one heading as the FIRST blockId)\n"
        "- formCard: form (may be led by one heading as the FIRST blockId)\n"
        "- content: heading (may lead), text, list\n"
        "- accordion: unknown\n"
        "- footer: footer\n"
        'Example valid plan: {"template":"withSidebar","density":"comfortable","primaryLinkIds":["mw-1","mw-3"],'
        '"sections":[{"component":"topbar","blockIds":["blk-0","blk-1"],"placement":"main"},'
        '{"component":"noticeStrip","blockIds":["blk-2"],"placement":"main"},'
        '{"component":"hero","blockIds":["blk-3"],"placement":"main"},'
        '{"component":"cardGrid","blockIds":["blk-6","blk-7"],"variant":"cols-2","placement":"side"}]}\n'
        f"Skeleton: {json.dumps(sanitized_skeleton)}"
    )

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=GeminiPlanResponse.model_json_schema(),
        ),
    )

    if getattr(response, "parsed", None) is not None:
        return PlanResponse.model_validate(response.parsed)
    if getattr(response, "text", None):
        return PlanResponse.model_validate_json(response.text)
    raise HTTPException(status_code=502, detail="Empty response from Gemini.")


def create_app(
    generator: Callable[[list[dict[str, object]]], LayoutResponse] = call_gemini,
    plan_generator: Callable[[dict[str, object]], PlanResponse] = call_gemini_plan,
) -> FastAPI:
    app = FastAPI(title="MorphWeb Layout API")
    plan_cache: dict[str, PlanResponse] = {}

    @app.post("/layout", response_model=LayoutResponse)
    def improve_layout(payload: LayoutRequest) -> LayoutResponse:
        start = time.perf_counter()
        model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
        sanitized = [
            {
                "id": f.id,
                "tag": f.tag,
                "type": f.type,
                "label": sanitize_label(f.label),
                "required": f.required,
            }
            for f in payload.fields
        ]
        try:
            layout = generator(sanitized)
        except HTTPException:
            raise
        except ClientError as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            err_info = format_client_error(exc, collect_request_texts(sanitized))
            logger.warning(
                "layout_502 model=%s duration_ms=%.1f exc=%s %s",
                model_name,
                duration_ms,
                type(exc).__name__,
                err_info,
            )
            raise HTTPException(status_code=502, detail="Failed to generate layout.") from exc
        except Exception as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            logger.warning(
                "layout_502 model=%s duration_ms=%.1f exc=%s",
                model_name,
                duration_ms,
                type(exc).__name__,
            )
            raise HTTPException(status_code=502, detail="Failed to generate layout.") from exc

        return validate_layout(layout, [f.id for f in payload.fields])

    @app.post("/plan", response_model=PlanResponse)
    def improve_plan(payload: PlanRequest) -> PlanResponse:
        start = time.perf_counter()
        model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
        sanitized = sanitize_skeleton(payload)
        cache_key = hashlib.sha256(json.dumps(sanitized, sort_keys=True).encode("utf-8")).hexdigest()
        if cache_key in plan_cache:
            duration_ms = (time.perf_counter() - start) * 1000
            logger.info("plan_ok model=%s duration_ms=%.1f cached=true", model_name, duration_ms)
            return plan_cache[cache_key]

        try:
            raw_plan = plan_generator(sanitized)
            validated = validate_plan(raw_plan, payload.blocks)
        except PlanValidationError as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            meta_str = " ".join(f"{k}={v}" for k, v in exc.meta.items())
            logger.warning(
                "plan_502 model=%s duration_ms=%.1f exc=%s rule=%s %s",
                model_name,
                duration_ms,
                type(exc).__name__,
                exc.rule,
                meta_str,
            )
            raise HTTPException(status_code=502, detail="Invalid layout plan.") from exc
        except ValidationError as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            is_extra = any(e.get("type") == "extra_forbidden" for e in exc.errors())
            rule = "extra_field" if is_extra else "schema_validation"
            logger.warning(
                "plan_502 model=%s duration_ms=%.1f exc=%s rule=%s",
                model_name,
                duration_ms,
                type(exc).__name__,
                rule,
            )
            raise HTTPException(status_code=502, detail="Invalid layout plan.") from exc
        except HTTPException as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            if exc.status_code == 502:
                logger.warning(
                    "plan_502 model=%s duration_ms=%.1f exc=%s",
                    model_name,
                    duration_ms,
                    type(exc).__name__,
                )
            raise
        except ClientError as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            err_info = format_client_error(exc, collect_request_texts(sanitized))
            logger.warning(
                "plan_502 model=%s duration_ms=%.1f exc=%s %s",
                model_name,
                duration_ms,
                type(exc).__name__,
                err_info,
            )
            raise HTTPException(status_code=502, detail="Invalid layout plan.") from exc
        except Exception as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            logger.warning(
                "plan_502 model=%s duration_ms=%.1f exc=%s",
                model_name,
                duration_ms,
                type(exc).__name__,
            )
            raise HTTPException(status_code=502, detail="Invalid layout plan.") from exc

        duration_ms = (time.perf_counter() - start) * 1000
        logger.info("plan_ok model=%s duration_ms=%.1f cached=false", model_name, duration_ms)
        plan_cache[cache_key] = validated
        return validated

    return app


app = create_app()
