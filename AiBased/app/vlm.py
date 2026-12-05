from __future__ import annotations

import base64
import io
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import httpx
from dotenv import load_dotenv
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"


@dataclass
class VLMConfig:
    """Resolved VLM provider configuration."""

    provider: str  # "gemini" | "openai" | "none"
    api_key: str = ""
    model: str = ""
    base_url: str = ""

    @property
    def is_configured(self) -> bool:
        if self.provider == "gemini":
            return bool(self.api_key)
        if self.provider == "openai":
            return bool(self.api_key or self.base_url)
        return False

    @property
    def is_local(self) -> bool:
        return self.provider == "openai" and (
            "127.0.0.1" in self.base_url or "localhost" in self.base_url
        )


def resolve_vlm_config(
    provider: Optional[str] = None,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
    base_url: Optional[str] = None,
) -> VLMConfig:
    """Resolve VLM config from explicit parameters first, then environment variables."""
    load_dotenv(ROOT_DIR / ".env", override=False)

    gemini_key = (api_key if (provider in (None, "", "gemini")) else None) or os.getenv("GEMINI_API_KEY", "").strip()
    openai_key = (api_key if provider == "openai" else None) or os.getenv("OPENAI_API_KEY", "").strip()
    env_base_url = (base_url or os.getenv("VLM_BASE_URL", "")).strip()
    env_provider = (provider or os.getenv("VLM_PROVIDER", "")).strip().lower()

    if env_provider == "openai" or (not env_provider and (openai_key or env_base_url) and not gemini_key):
        return VLMConfig(
            provider="openai",
            api_key=openai_key or "local",
            model=(model or os.getenv("VLM_MODEL", "") or DEFAULT_OPENAI_MODEL).strip(),
            base_url=(env_base_url or "https://api.openai.com/v1").rstrip("/"),
        )

    if env_provider in ("", "gemini") and gemini_key:
        return VLMConfig(
            provider="gemini",
            api_key=gemini_key,
            model=(model or os.getenv("GEMINI_MODEL", "") or os.getenv("VLM_MODEL", "") or DEFAULT_GEMINI_MODEL).strip(),
        )

    return VLMConfig(provider="none")


def _encode_image_b64(image_path: str | Path, max_dim: int = 1600, quality: int = 85) -> str:
    """Load an image, resize proportionally if needed, and encode as base64 JPEG."""
    with Image.open(image_path) as img:
        if img.mode != "RGB":
            img = img.convert("RGB")
        w, h = img.size
        longest = max(w, h)
        if longest > max_dim:
            scale = max_dim / float(longest)
            img = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        return base64.b64encode(buf.getvalue()).decode("ascii")


def _extract_json(raw_text: str) -> Any:
    """Parse JSON from VLM output, stripping markdown code fences if present."""
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"(\{.*\}|\[.*\])", text, flags=re.DOTALL)
        if match:
            return json.loads(match.group(1))
        raise


def call_vlm_json(
    cfg: VLMConfig,
    prompt: str,
    images: list[tuple[int, str | Path]],
    max_dim: int = 1600,
) -> dict[str, Any]:
    """
    Send a prompt and labeled page images [(page_number, image_path), ...] to the
    configured VLM and return parsed JSON.
    """
    if not cfg.is_configured:
        raise RuntimeError("VLM is not configured. Provide GEMINI_API_KEY or VLM_BASE_URL/OPENAI_API_KEY.")

    if cfg.provider == "gemini":
        parts: list[dict[str, Any]] = [{"text": prompt}]
        for page_num, path in images:
            parts.append({"text": f"[Page {page_num}]"})
            parts.append({
                "inlineData": {
                    "mimeType": "image/jpeg",
                    "data": _encode_image_b64(path, max_dim=max_dim),
                }
            })

        url = f"https://generativelanguage.googleapis.com/v1beta/models/{cfg.model}:generateContent"
        payload = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        }
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": cfg.api_key,
        }
        with httpx.Client(timeout=httpx.Timeout(180.0, connect=20.0)) as client:
            resp = client.post(url, headers=headers, json=payload)
        if resp.status_code >= 400:
            raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text[:500]}")
        data = resp.json()
        candidates = data.get("candidates") or []
        if not candidates:
            raise RuntimeError(f"Gemini returned no candidates: {json.dumps(data)[:400]}")
        text_parts = [
            p.get("text", "")
            for p in (candidates[0].get("content", {}).get("parts") or [])
            if "text" in p
        ]
        return _extract_json("\n".join(text_parts))

    if cfg.provider == "openai":
        effective_dim = min(max_dim, 1024) if cfg.is_local else max_dim
        detail = "auto" if cfg.is_local else "high"
        content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
        for page_num, path in images:
            content.append({"type": "text", "text": f"[Page {page_num}]"})
            b64 = _encode_image_b64(path, max_dim=effective_dim)
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": detail},
            })

        url = f"{cfg.base_url}/chat/completions"
        payload = {
            "model": cfg.model,
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": content}],
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {cfg.api_key}",
        }
        timeout_sec = 600.0 if cfg.is_local else 180.0
        with httpx.Client(timeout=httpx.Timeout(timeout_sec, connect=20.0)) as client:
            resp = client.post(url, headers=headers, json=payload)
        if resp.status_code >= 400:
            raise RuntimeError(f"OpenAI-compatible VLM error ({resp.status_code}): {resp.text[:500]}")
        data = resp.json()
        raw_text = data["choices"][0]["message"]["content"]
        return _extract_json(raw_text)

    raise RuntimeError(f"Unsupported VLM provider: {cfg.provider}")


def classify_document_pages(
    cfg: VLMConfig,
    pages: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Classify all pages in a combined PDF as question_paper, cover_page, answer_page,
    or blank_page, and extract student metadata from any cover/OMR page.
    """
    prompt = """You are analyzing a scanned university exam PDF that may contain:
1. Printed Question Paper pages (may be rotated 90 degrees).
2. Answer-book Cover / OMR front sheet with Roll No, Student Name, Subject, Marks grid.
3. Handwritten Student Answer pages (may be in English, Hindi/Devanagari, or bilingual, and may be rotated).
4. Blank pages.

For EVERY page image provided, return JSON matching this exact schema:
{
  "student_info": {
    "student_name": string or null,
    "roll_no": string or null,
    "registration_no": string or null,
    "subject": string or null,
    "paper_code": string or null
  },
  "pages": [
    {
      "page_number": integer,
      "page_type": "question_paper" | "cover_page" | "answer_page" | "blank_page",
      "reason": string
    }
  ]
}"""
    chunk_size = 2 if cfg.is_local else len(pages) or 1
    merged_student: dict[str, Any] = {}
    merged_pages: list[dict[str, Any]] = []
    for i in range(0, len(pages), chunk_size):
        chunk = pages[i : i + chunk_size]
        images = [(p["page_number"], p["image_path"]) for p in chunk]
        res = call_vlm_json(cfg, prompt, images, max_dim=950)
        si = res.get("student_info") or {}
        for k, v in si.items():
            if v and not merged_student.get(k):
                merged_student[k] = v
        merged_pages.extend(res.get("pages") or [])
    return {"student_info": merged_student, "pages": merged_pages}


def _merge_question_paper_chunks(chunks: list[dict[str, Any]]) -> dict[str, Any]:
    merged: dict[str, Any] = {
        "exam_title": None,
        "subject": None,
        "paper_code": None,
        "full_marks": None,
        "pass_marks": None,
        "sections": [],
    }
    sec_by_id: dict[str, dict[str, Any]] = {}
    seen_qids: set[str] = set()

    for ch in chunks:
        for field in ("exam_title", "subject", "paper_code", "full_marks", "pass_marks"):
            if merged.get(field) is None and ch.get(field) is not None:
                merged[field] = ch[field]
        for sec in ch.get("sections") or []:
            sid = str(sec.get("section_id") or "A")
            if sid not in sec_by_id:
                new_sec = {
                    "section_id": sid,
                    "title": sec.get("title") or f"Section {sid}",
                    "instructions": sec.get("instructions") or "",
                    "marks_per_question": sec.get("marks_per_question") or 0,
                    "required_count": sec.get("required_count"),
                    "total_section_marks": sec.get("total_section_marks"),
                    "questions": [],
                }
                sec_by_id[sid] = new_sec
                merged["sections"].append(new_sec)
            else:
                target = sec_by_id[sid]
                if not target.get("instructions") and sec.get("instructions"):
                    target["instructions"] = sec["instructions"]
                if not target.get("required_count") and sec.get("required_count"):
                    target["required_count"] = sec["required_count"]
                if not target.get("total_section_marks") and sec.get("total_section_marks"):
                    target["total_section_marks"] = sec["total_section_marks"]
                if not target.get("marks_per_question") and sec.get("marks_per_question"):
                    target["marks_per_question"] = sec["marks_per_question"]

            for q in sec.get("questions") or []:
                qid = str(q.get("question_id") or "").strip()
                if qid and qid not in seen_qids:
                    seen_qids.add(qid)
                    sec_by_id[sid]["questions"].append(q)
    return merged


def extract_question_paper(
    cfg: VLMConfig,
    qp_pages: list[dict[str, Any]],
) -> dict[str, Any]:
    """Extract structured sections, questions, marks, and answer keys from question paper pages."""
    prompt = """You are an expert academic examiner. Carefully read ALL the provided printed Question Paper page images (note: some pages may be rotated 90 degrees and may be bilingual Hindi + English).

Extract the complete structure of the question paper, every section's instructions (especially how many questions must be attempted, e.g., "Attempt all", "Answer any four", "Answer any three"), every individual question/sub-question, its exact marks, and a concise expected answer / marking key.

For MCQs, list the correct option and answer text in `expected_answer`.
For short/long descriptive questions, summarize the key points expected for full marks in `expected_answer`.

Return strict JSON matching this exact schema:
{
  "exam_title": string or null,
  "subject": string or null,
  "paper_code": string or null,
  "full_marks": number or null,
  "pass_marks": number or null,
  "sections": [
    {
      "section_id": string,
      "title": string,
      "instructions": string,
      "marks_per_question": number,
      "required_count": integer or null,
      "total_section_marks": number or null,
      "questions": [
        {
          "question_id": string,
          "question_text": string,
          "max_marks": number,
          "question_type": "mcq" | "short" | "long" | "numerical" | "other",
          "expected_answer": string
        }
      ]
    }
  ]
}

Use clean, consistent question IDs like "1(a)", "1(b)", ..., "2(a)", "2(b)", ..., "3(a)"."""
    chunk_size = 1 if cfg.is_local else len(qp_pages) or 1
    if chunk_size >= len(qp_pages):
        images = [(p["page_number"], p["image_path"]) for p in qp_pages]
        return call_vlm_json(cfg, prompt, images, max_dim=1600)

    chunks: list[dict[str, Any]] = []
    active_sec_hint = ""
    for i in range(0, len(qp_pages), chunk_size):
        chunk = qp_pages[i : i + chunk_size]
        images = [(p["page_number"], p["image_path"]) for p in chunk]
        extra = f"\nNote: Previous page belonged to Section '{active_sec_hint}'. Preserve section_id if continuing.\n" if active_sec_hint else ""
        res = call_vlm_json(cfg, prompt + extra, images, max_dim=1024)
        if res.get("sections"):
            active_sec_hint = str(res["sections"][-1].get("section_id") or active_sec_hint)
        chunks.append(res)
    return _merge_question_paper_chunks(chunks)


def map_answer_pages(
    cfg: VLMConfig,
    answer_pages: list[dict[str, Any]],
    question_paper: dict[str, Any],
) -> dict[str, Any]:
    """Map handwritten answer pages to question IDs from the extracted question paper."""
    qp_summary = []
    for sec in question_paper.get("sections", []):
        for q in sec.get("questions", []):
            qp_summary.append({
                "question_id": q["question_id"],
                "section_id": sec.get("section_id"),
                "max_marks": q.get("max_marks"),
                "question_text": (q.get("question_text") or "")[:180],
            })

    prompt = f"""You are mapping handwritten student answer-book pages to the exact question IDs from the Question Paper below.
Pages may be rotated 90 degrees, handwritten in Hindi (Devanagari) and/or English.
IMPORTANT:
- One page may contain the end of one question at the top AND the start of a new question below (e.g. ["1(j)", "2(a)"]). List ALL question IDs answered on that page in order.
- A single question's answer may span multiple consecutive pages (carry forward the active question_id until a new question heading appears).
- Use the exact `question_id` strings from the Question Paper list below.

Question Paper Questions:
{json.dumps(qp_summary, ensure_ascii=False)}

Return strict JSON matching this schema:
{{
  "pages": [
    {{
      "page_number": integer,
      "page_type": "answer_page" | "blank_page" | "cover_page",
      "question_ids": [string],
      "detected_heading": string or null,
      "region_note": string,
      "confidence": number
    }}
  ]
}}"""
    # Process in smaller chunks for local VLMs with limited context windows
    all_mapped: list[dict[str, Any]] = []
    chunk_size = 2 if cfg.is_local else 12
    for i in range(0, len(answer_pages), chunk_size):
        chunk = answer_pages[i : i + chunk_size]
        # Include 1 preceding page context note if continuing across chunks
        extra_note = ""
        if i > 0 and all_mapped:
            prev = all_mapped[-1]
            extra_note = f"\nContext: Page {prev['page_number']} ended with question_ids={prev.get('question_ids')}.\n"
        images = [(p["page_number"], p["image_path"]) for p in chunk]
        res = call_vlm_json(cfg, prompt + extra_note, images, max_dim=1400)
        all_mapped.extend(res.get("pages", []))
    return {"pages": all_mapped}


def evaluate_question_batch(
    cfg: VLMConfig,
    questions_with_pages: list[dict[str, Any]],
    page_lookup: dict[int, dict[str, Any]],
    subject_context: str = "",
) -> list[dict[str, Any]]:
    """
    Evaluate a batch of questions using the question paper details and the exact
    answer-book page images where the student wrote those answers.
    """
    unique_page_nums: list[int] = []
    seen = set()
    for item in questions_with_pages:
        for pn in item["pages"]:
            if pn not in seen and pn in page_lookup:
                seen.add(pn)
                unique_page_nums.append(pn)
    unique_page_nums.sort()

    images = [(pn, page_lookup[pn]["image_path"]) for pn in unique_page_nums]

    prompt = f"""You are a fair, thorough university examiner evaluating a student's handwritten answers strictly based on the Question Paper and marking scheme.
Subject / Exam Context: {subject_context or "University Examination"}

Notes on reading the pages:
- Pages may be rotated 90 degrees and handwritten in Hindi (Devanagari), English, or both.
- Only evaluate the questions listed below using the provided answer pages.
- Award partial marks fairly for descriptive answers based on accuracy, completeness, key historical/technical facts, structure, and relevance to the question asked in the Question Paper.
- For MCQs/objective questions, check whether the student's selected option and/or written answer matches the expected answer from the Question Paper (full marks if correct, 0 if incorrect).
- Use half-mark (0.5) increments where appropriate for descriptive answers. Never exceed `max_marks`.

Questions to evaluate:
{json.dumps(questions_with_pages, ensure_ascii=False, indent=2)}

Return strict JSON matching this exact schema:
{{
  "evaluations": [
    {{
      "question_id": string,
      "marks_awarded": number,
      "student_answer_summary": string,
      "evaluation_remarks": string,
      "confidence": number,
      "review_required": boolean
    }}
  ]
}}"""
    res = call_vlm_json(cfg, prompt, images, max_dim=1600)
    return res.get("evaluations", [])
