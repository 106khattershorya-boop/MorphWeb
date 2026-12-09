import hashlib
import json
import os
import re
from enum import Enum
from pathlib import Path
from typing import Callable

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from google import genai
from google.genai import types
from pydantic import BaseModel, ConfigDict, Field

load_dotenv(Path(__file__).resolve().parent / ".env")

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


class PlanSection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    component: PlanComponent
    blockIds: list[str]
    variant: PlanVariant | None = None


class PlanResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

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


def validate_plan(plan: PlanResponse, blocks: list[SkeletonBlockInput]) -> PlanResponse:
    block_types = {b.id: b.type for b in blocks}
    used: set[str] = set()

    for section in plan.sections:
        allowed_types = COMPONENT_BLOCK_RULES.get(section.component)
        for bid in section.blockIds:
            if bid not in block_types or bid in used:
                raise HTTPException(status_code=502, detail="Invalid layout plan.")
            if allowed_types is not None and block_types[bid] not in allowed_types:
                raise HTTPException(status_code=502, detail="Invalid layout plan.")
            used.add(bid)

    return plan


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
        "Do not invent ids, duplicate ids, or write any text. "
        "Use cardGrid only for list/nav, dataTable only for table, formCard only for form, noticeStrip only for notice.\n"
        f"Skeleton: {json.dumps(sanitized_skeleton)}"
    )

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=PlanResponse,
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
        except Exception as exc:
            raise HTTPException(status_code=502, detail="Failed to generate layout.") from exc

        return validate_layout(layout, [f.id for f in payload.fields])

    @app.post("/plan", response_model=PlanResponse)
    def improve_plan(payload: PlanRequest) -> PlanResponse:
        sanitized = sanitize_skeleton(payload)
        cache_key = hashlib.sha256(json.dumps(sanitized, sort_keys=True).encode("utf-8")).hexdigest()
        if cache_key in plan_cache:
            return plan_cache[cache_key]

        try:
            raw_plan = plan_generator(sanitized)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail="Invalid layout plan.") from exc

        validated = validate_plan(raw_plan, payload.blocks)
        plan_cache[cache_key] = validated
        return validated

    return app


app = create_app()
