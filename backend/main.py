import os
import re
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


def sanitize_label(label: str) -> str:
    redacted = EMAIL_RE.sub("[email]", label)
    redacted = LONG_DIGITS_RE.sub("[number]", redacted)
    return redacted[:MAX_LABEL_LENGTH].strip()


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


def create_app(
    generator: Callable[[list[dict[str, object]]], LayoutResponse] = call_gemini,
) -> FastAPI:
    app = FastAPI(title="MorphWeb Layout API")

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

    return app


app = create_app()
