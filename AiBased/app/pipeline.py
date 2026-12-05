from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Optional

import cv2
import fitz
import numpy as np
from PIL import Image

from .vlm import (
    VLMConfig,
    classify_document_pages,
    evaluate_question_batch,
    extract_question_paper,
    map_answer_pages,
)

QUESTION_PATTERNS = [
    re.compile(r"^\s*(?:Q(?:uestion)?\s*)?(\d{1,2})\s*[\.\):\-]", re.I),
    re.compile(r"^\s*(\d{1,2})\s*[\.\)]\s+"),
    re.compile(r"^\s*(\d{1,2})\s*[\(\.]\s*([a-d])\s*[\)\.]?", re.I),
]


def render_pages(
    pdf_path: Path,
    image_dir: Path,
    prefix: str = "page",
    url_prefix: str = "/api/jobs/unknown/pages",
    dpi: int = 150,
) -> list[dict[str, Any]]:
    """Render every page of a PDF to JPEG images."""
    doc = fitz.open(pdf_path)
    pages: list[dict[str, Any]] = []
    image_dir.mkdir(parents=True, exist_ok=True)
    for idx, page in enumerate(doc):
        pix = page.get_pixmap(matrix=fitz.Matrix(dpi / 72, dpi / 72), alpha=False)
        img_path = image_dir / f"{prefix}_{idx + 1:03d}.jpg"
        pix.save(img_path)
        embedded_text = page.get_text().strip()
        pages.append({
            "page_number": idx + 1,
            "image_path": str(img_path),
            "image_url": f"{url_prefix}/{idx + 1}/image",
            "width": pix.width,
            "height": pix.height,
            "embedded_text": embedded_text,
        })
    doc.close()
    return pages


def preprocess_image(path: str) -> np.ndarray:
    img = cv2.imread(path)
    if img is None:
        raise ValueError(f"Cannot read rendered page: {path}")
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    # Mild denoise and contrast normalization; retain handwriting strokes.
    denoised = cv2.fastNlMeansDenoising(gray, None, h=8, templateWindowSize=7, searchWindowSize=21)
    return cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(denoised)


def ocr_page(image_path: str, embedded_text: str = "") -> tuple[str, str]:
    """
    Use embedded PDF text when available; otherwise optional local Tesseract OCR.
    Returns (text, engine_status).
    """
    if embedded_text.strip():
        return embedded_text, "pdf_text"
    try:
        import pytesseract

        img = preprocess_image(image_path)
        text = pytesseract.image_to_string(Image.fromarray(img), config="--psm 6")
        if text.strip():
            return text, "tesseract"
        return "", "tesseract_no_text"
    except Exception as exc:
        return "", f"ocr_unavailable: {type(exc).__name__}"


def detect_question_heading(text: str) -> tuple[str | None, str | None]:
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    for line in lines[:12]:
        for pat in QUESTION_PATTERNS:
            m = pat.match(line)
            if m:
                q = m.group(1)
                sub = m.group(2).lower() if m.lastindex and m.lastindex >= 2 else None
                return (f"Q{q}{'(' + sub + ')' if sub else ''}", line)
    return None, None


def _parse_question_ids(raw: Optional[str]) -> list[str]:
    if not raw:
        return []
    parts = [x.strip() for x in re.split(r"[,;/]+", raw) if x.strip()]
    return parts


def _normalize_qid(qid: str) -> str:
    """Normalize question IDs like 'Q1(a)' and '1(a)' for matching."""
    return re.sub(r"\s+", "", qid.strip()).lstrip("Qq")


def _build_segments(pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[str, list[int]] = {}
    by_page = {p["page_number"]: p for p in pages}
    for p in pages:
        qids = p.get("question_ids") or _parse_question_ids(p.get("question_id"))
        for q in qids:
            groups.setdefault(q, []).append(p["page_number"])
    segments = []
    for q, nums in groups.items():
        unique_nums = sorted(set(nums))
        segments.append({
            "question_id": q,
            "start_page": min(unique_nums),
            "end_page": max(unique_nums),
            "pages": unique_nums,
            "confidence": round(min(by_page[n]["confidence"] for n in unique_nums), 2),
            "review_required": any(by_page[n]["review_required"] for n in unique_nums),
        })
    return segments


def recompute_evaluation_totals(result: dict[str, Any]) -> dict[str, Any]:
    """
    Apply section optionality rules (e.g. 'Attempt any 4') and recompute
    section subtotals, grand total, and pass/fail status.
    """
    qp = result.get("question_paper") or {}
    evaluation = result.get("evaluation") or {}
    q_evals: list[dict[str, Any]] = evaluation.get("question_evaluations") or []
    if not q_evals:
        return result

    sec_meta: dict[str, dict[str, Any]] = {}
    for sec in qp.get("sections") or []:
        sec_id = str(sec.get("section_id") or "")
        sec_meta[sec_id] = sec

    by_section: dict[str, list[dict[str, Any]]] = {}
    for item in q_evals:
        sec_id = str(item.get("section_id") or "")
        by_section.setdefault(sec_id, []).append(item)

    section_summaries: list[dict[str, Any]] = []
    total_awarded = 0.0
    total_max = 0.0

    # Preserve QP section ordering where available
    ordered_sec_ids = [str(s.get("section_id") or "") for s in (qp.get("sections") or [])]
    for sec_id in by_section:
        if sec_id not in ordered_sec_ids:
            ordered_sec_ids.append(sec_id)

    for sec_id in ordered_sec_ids:
        items = by_section.get(sec_id, [])
        sec = sec_meta.get(sec_id, {})
        req_count = sec.get("required_count")

        attempted = [x for x in items if x.get("status") != "unattempted"]
        unattempted = [x for x in items if x.get("status") == "unattempted"]

        for x in unattempted:
            x["marks_awarded"] = 0.0
            x["counted_in_total"] = False

        if req_count and isinstance(req_count, int) and req_count > 0 and len(attempted) > req_count:
            ranked = sorted(
                attempted,
                key=lambda x: (float(x.get("marks_awarded") or 0.0), 1 if x.get("manually_confirmed") else 0),
                reverse=True,
            )
            for idx, x in enumerate(ranked):
                if idx < req_count:
                    x["counted_in_total"] = True
                    x["status"] = "evaluated"
                else:
                    x["counted_in_total"] = False
                    x["status"] = "extra_optional"
        else:
            for x in attempted:
                x["counted_in_total"] = True
                if x.get("status") == "extra_optional":
                    x["status"] = "evaluated"

        sec_awarded = round(sum(float(x.get("marks_awarded") or 0.0) for x in items if x.get("counted_in_total")), 2)
        sec_max = sec.get("total_section_marks")
        if sec_max is None:
            if req_count and sec.get("marks_per_question"):
                sec_max = float(req_count) * float(sec["marks_per_question"])
            else:
                sec_max = sum(float(x.get("max_marks") or 0.0) for x in items)

        total_awarded += sec_awarded
        total_max += float(sec_max or 0.0)

        section_summaries.append({
            "section_id": sec_id,
            "title": sec.get("title") or f"Section {sec_id}",
            "instructions": sec.get("instructions") or "",
            "marks_awarded": sec_awarded,
            "max_marks": round(float(sec_max or 0.0), 2),
            "required_count": req_count,
            "attempted_count": len(attempted),
        })

    qp_full_marks = qp.get("full_marks")
    effective_max = float(qp_full_marks) if qp_full_marks is not None else total_max
    pass_marks = qp.get("pass_marks")
    total_awarded = round(total_awarded, 2)

    if pass_marks is not None:
        result_status = "PASS" if total_awarded >= float(pass_marks) else "FAIL"
    else:
        result_status = "EVALUATED"

    evaluation["section_summaries"] = section_summaries
    evaluation["total_marks_awarded"] = total_awarded
    evaluation["total_max_marks"] = round(effective_max, 2)
    evaluation["pass_marks"] = pass_marks
    evaluation["result_status"] = result_status
    result["evaluation"] = evaluation
    return result


def evaluate_from_question_paper(
    vlm_cfg: VLMConfig,
    question_paper: dict[str, Any],
    pages: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Evaluate every question in `question_paper` against the mapped answer `pages`.
    """
    page_lookup = {p["page_number"]: p for p in pages if p.get("page_type") not in ("question_paper", "cover_page")}

    # Map normalized question_id -> sorted list of page numbers
    qid_to_pages: dict[str, list[int]] = {}
    for p in page_lookup.values():
        qids = p.get("question_ids") or _parse_question_ids(p.get("question_id"))
        for q in qids:
            norm = _normalize_qid(q)
            qid_to_pages.setdefault(norm, []).append(p["page_number"])

    # Also build prefix fallback (e.g. if page was tagged "Q1", match "1(a)".."1(j)")
    def find_pages_for_question(qid: str) -> list[int]:
        norm = _normalize_qid(qid)
        if norm in qid_to_pages:
            return sorted(set(qid_to_pages[norm]))
        # Check parent prefix e.g. "1" for "1(a)"
        parent = re.match(r"^(\d+)", norm)
        if parent and parent.group(1) in qid_to_pages:
            return sorted(set(qid_to_pages[parent.group(1)]))
        return []

    subject_context = " | ".join(
        str(x) for x in (question_paper.get("exam_title"), question_paper.get("subject"), question_paper.get("paper_code")) if x
    )

    attempted_mcq: list[dict[str, Any]] = []
    attempted_desc: list[dict[str, Any]] = []
    all_question_records: list[dict[str, Any]] = []

    for sec in question_paper.get("sections") or []:
        sec_id = str(sec.get("section_id") or "")
        for q in sec.get("questions") or []:
            qid = str(q["question_id"])
            q_pages = find_pages_for_question(qid)
            max_marks = float(q.get("max_marks") or sec.get("marks_per_question") or 0.0)
            record = {
                "question_id": qid,
                "section_id": sec_id,
                "question_text": q.get("question_text") or "",
                "question_type": q.get("question_type") or "other",
                "expected_answer": q.get("expected_answer") or "",
                "max_marks": max_marks,
                "marks_awarded": 0.0,
                "status": "evaluated" if q_pages else "unattempted",
                "counted_in_total": False,
                "pages": q_pages,
                "student_answer_summary": "" if q_pages else "Not attempted",
                "evaluation_remarks": "" if q_pages else "No solution pages mapped for this question.",
                "confidence": 1.0 if not q_pages else 0.0,
                "review_required": False,
                "manually_confirmed": False,
            }
            all_question_records.append(record)
            if q_pages:
                payload = {
                    "question_id": qid,
                    "question_text": record["question_text"],
                    "question_type": record["question_type"],
                    "max_marks": max_marks,
                    "expected_answer": record["expected_answer"],
                    "pages": q_pages,
                }
                if record["question_type"] == "mcq":
                    attempted_mcq.append(payload)
                else:
                    attempted_desc.append(payload)

    eval_by_norm: dict[str, dict[str, Any]] = {}

    # Evaluate MCQs in batches of up to 12
    for i in range(0, len(attempted_mcq), 12):
        batch = attempted_mcq[i : i + 12]
        for ev in evaluate_question_batch(vlm_cfg, batch, page_lookup, subject_context):
            eval_by_norm[_normalize_qid(str(ev["question_id"]))] = ev

    # Evaluate descriptive questions in small batches
    max_q_per_batch = 1 if vlm_cfg.is_local else 2
    max_p_per_batch = 3 if vlm_cfg.is_local else 6
    desc_batches: list[list[dict[str, Any]]] = []
    current_batch: list[dict[str, Any]] = []
    current_pages: set[int] = set()
    for item in attempted_desc:
        item_pages = set(item["pages"])
        if current_batch and (len(current_batch) >= max_q_per_batch or len(current_pages | item_pages) > max_p_per_batch):
            desc_batches.append(current_batch)
            current_batch = [item]
            current_pages = set(item_pages)
        else:
            current_batch.append(item)
            current_pages |= item_pages
    if current_batch:
        desc_batches.append(current_batch)

    for batch in desc_batches:
        for ev in evaluate_question_batch(vlm_cfg, batch, page_lookup, subject_context):
            eval_by_norm[_normalize_qid(str(ev["question_id"]))] = ev

    for record in all_question_records:
        if record["status"] == "unattempted":
            continue
        ev = eval_by_norm.get(_normalize_qid(record["question_id"]))
        if ev:
            raw_marks = float(ev.get("marks_awarded") or 0.0)
            record["marks_awarded"] = round(max(0.0, min(record["max_marks"], raw_marks)), 2)
            record["student_answer_summary"] = str(ev.get("student_answer_summary") or "")
            record["evaluation_remarks"] = str(ev.get("evaluation_remarks") or "")
            record["confidence"] = round(float(ev.get("confidence") or 0.75), 2)
            record["review_required"] = bool(ev.get("review_required", record["confidence"] < 0.75))
        else:
            record["review_required"] = True
            record["evaluation_remarks"] = "AI evaluator did not return a score for this question; manual review needed."

    return {
        "status": "completed",
        "engine": f"{vlm_cfg.provider}:{vlm_cfg.model}",
        "question_evaluations": all_question_records,
    }


def _heuristic_analyze(
    pages: list[dict[str, Any]],
    job_id: str,
    qp_start_page: Optional[int],
    qp_end_page: Optional[int],
    answer_start_page: Optional[int],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Fallback heuristic page pipeline when no VLM provider/key is configured."""
    page_results: list[dict[str, Any]] = []
    previous_question: Optional[str] = None
    qp_pages_nums: list[int] = []

    for p in pages:
        n = p["page_number"]
        text, ocr_status = ocr_page(p["image_path"], p.get("embedded_text", ""))

        if qp_end_page is not None and (qp_start_page or 1) <= n <= qp_end_page:
            qp_pages_nums.append(n)
            page_results.append({
                "page_number": n,
                "question_id": None,
                "question_ids": [],
                "page_type": "question_paper",
                "confidence": 1.0,
                "detected_heading": None,
                "ocr_engine": ocr_status,
                "ocr_text": text[:4000],
                "review_required": False,
                "reason": "Marked as Question Paper page by specified page range.",
                "image_url": p["image_url"],
                "image_path": p["image_path"],
            })
            continue

        if answer_start_page is not None and n < answer_start_page:
            page_results.append({
                "page_number": n,
                "question_id": None,
                "question_ids": [],
                "page_type": "cover_page",
                "confidence": 1.0,
                "detected_heading": None,
                "ocr_engine": ocr_status,
                "ocr_text": text[:4000],
                "review_required": False,
                "reason": "Front/Cover/OMR page before answer start page.",
                "image_url": p["image_url"],
                "image_path": p["image_path"],
            })
            continue

        q, heading = detect_question_heading(text)
        if q:
            assigned = q
            qids = [q]
            page_type = "answer_page"
            confidence = 0.82 if ocr_status in ("tesseract", "pdf_text") else 0.35
            reason = "Possible question number/heading detected near top of page."
            previous_question = q
        elif previous_question:
            assigned = previous_question
            qids = [previous_question]
            page_type = "possible_continuation"
            confidence = 0.48 if text.strip() else 0.15
            reason = "No new question heading detected; inherited previous question as a suggestion."
        else:
            assigned = None
            qids = []
            page_type = "answer_page" if (answer_start_page is not None and n >= answer_start_page) else "unassigned"
            confidence = 0.10
            reason = "OCR unavailable or no question heading detected. Configure GEMINI_API_KEY for AI evaluation."

        page_results.append({
            "page_number": n,
            "question_id": assigned,
            "question_ids": qids,
            "page_type": page_type,
            "confidence": round(confidence, 2),
            "detected_heading": heading,
            "ocr_engine": ocr_status,
            "ocr_text": text[:4000],
            "review_required": True,
            "reason": reason,
            "image_url": p["image_url"],
            "image_path": p["image_path"],
        })

    qp_stub = {
        "exam_title": None,
        "subject": None,
        "paper_code": None,
        "full_marks": None,
        "pass_marks": None,
        "qp_pages": qp_pages_nums,
        "sections": [],
    }
    return page_results, qp_stub


def analyze_pdf(
    pdf_path: Path,
    job_id: str,
    out_dir: Path,
    qp_pdf_path: Optional[Path] = None,
    qp_start_page: Optional[int] = None,
    qp_end_page: Optional[int] = None,
    answer_start_page: Optional[int] = None,
    vlm_cfg: Optional[VLMConfig] = None,
) -> dict[str, Any]:
    """
    Render PDF(s), separate Question Paper / Cover / Answer pages, extract the
    Question Paper structure, map handwritten answers, and evaluate answers
    strictly based on the Question Paper.
    """
    pages = render_pages(
        pdf_path,
        out_dir / "pages",
        prefix="page",
        url_prefix=f"/api/jobs/{job_id}/pages",
    )

    qp_pages: list[dict[str, Any]] = []
    if qp_pdf_path is not None:
        qp_pages = render_pages(
            qp_pdf_path,
            out_dir / "qp_pages",
            prefix="qp",
            url_prefix=f"/api/jobs/{job_id}/qp-pages",
        )

    if not vlm_cfg or not vlm_cfg.is_configured:
        page_results, qp_stub = _heuristic_analyze(pages, job_id, qp_start_page, qp_end_page, answer_start_page)
        if qp_pages:
            qp_stub["qp_pages"] = [p["page_number"] for p in qp_pages]
        for p in page_results:
            p.pop("image_path", None)
        return {
            "job_id": job_id,
            "filename": pdf_path.name,
            "question_paper_filename": qp_pdf_path.name if qp_pdf_path else None,
            "page_count": len(page_results),
            "status": "analysis_complete",
            "mode": "heuristic_only",
            "warning": "VLM API key not configured (set GEMINI_API_KEY in .env or pass API key in UI). Showing rendered pages & heuristic mapping only.",
            "student_info": {},
            "question_paper": qp_stub,
            "evaluation": {
                "status": "vlm_unconfigured",
                "engine": "none",
                "message": "Set GEMINI_API_KEY (or VLM_BASE_URL/OPENAI_API_KEY) to enable automatic question-paper-based evaluation.",
                "section_summaries": [],
                "question_evaluations": [],
                "total_marks_awarded": 0.0,
                "total_max_marks": 0.0,
                "pass_marks": None,
                "result_status": "PENDING_EVALUATION",
            },
            "segments": _build_segments(page_results),
            "pages": page_results,
        }

    # --- VLM-powered Question-Paper-Based Evaluation ---
    student_info: dict[str, Any] = {}
    classified_map: dict[int, dict[str, Any]] = {}

    if qp_pages:
        # Separate QP PDF uploaded; classify answer-book pages to separate cover/OMR vs answers
        if answer_start_page is not None:
            for p in pages:
                n = p["page_number"]
                classified_map[n] = {
                    "page_type": "cover_page" if n < answer_start_page else "answer_page",
                    "reason": "Cover/OMR page before answer start." if n < answer_start_page else "Answer sheet page.",
                }
            front_pages = [p for p in pages if p["page_number"] < answer_start_page]
            if front_pages:
                cls = classify_document_pages(vlm_cfg, front_pages)
                student_info = cls.get("student_info") or {}
        else:
            cls = classify_document_pages(vlm_cfg, pages)
            student_info = cls.get("student_info") or {}
            for item in cls.get("pages") or []:
                classified_map[int(item["page_number"])] = item
    else:
        # Combined PDF
        if qp_end_page is not None:
            qp_s = qp_start_page or 1
            for p in pages:
                n = p["page_number"]
                if qp_s <= n <= qp_end_page:
                    classified_map[n] = {"page_type": "question_paper", "reason": "Question paper page (user-specified range)."}
            qp_pages = [p for p in pages if qp_s <= p["page_number"] <= qp_end_page]

            if answer_start_page is not None:
                cover_pages = [p for p in pages if qp_end_page < p["page_number"] < answer_start_page]
                for p in pages:
                    n = p["page_number"]
                    if qp_end_page < n < answer_start_page:
                        classified_map[n] = {"page_type": "cover_page", "reason": "Cover / OMR front sheet."}
                    elif n >= answer_start_page:
                        classified_map[n] = {"page_type": "answer_page", "reason": "Student answer page."}
                if cover_pages:
                    cls = classify_document_pages(vlm_cfg, cover_pages)
                    student_info = cls.get("student_info") or {}
            else:
                remaining = [p for p in pages if p["page_number"] > qp_end_page]
                if remaining:
                    cls = classify_document_pages(vlm_cfg, remaining)
                    student_info = cls.get("student_info") or {}
                    for item in cls.get("pages") or []:
                        classified_map[int(item["page_number"])] = item
        else:
            # Fully automatic page classification across the whole PDF
            cls = classify_document_pages(vlm_cfg, pages)
            student_info = cls.get("student_info") or {}
            for item in cls.get("pages") or []:
                classified_map[int(item["page_number"])] = item
            if answer_start_page is not None:
                for p in pages:
                    n = p["page_number"]
                    if n >= answer_start_page and classified_map.get(n, {}).get("page_type") != "blank_page":
                        classified_map[n] = {"page_type": "answer_page", "reason": "Answer page (>= answer_start_page)."}
            qp_pages = [
                p for p in pages
                if classified_map.get(p["page_number"], {}).get("page_type") == "question_paper"
            ]

    if not qp_pages:
        raise ValueError("No Question Paper pages were found or specified. Upload a Question Paper PDF or set Question Paper page range.")

    # Stage 1: Extract structured Question Paper
    question_paper = extract_question_paper(vlm_cfg, qp_pages)
    question_paper["qp_pages"] = [p["page_number"] for p in qp_pages]
    question_paper["qp_source"] = "separate_pdf" if qp_pdf_path else "combined_pdf"

    # Stage 2: Map Answer Pages to Question Paper IDs
    answer_pages = [
        p for p in pages
        if classified_map.get(p["page_number"], {}).get("page_type") == "answer_page"
    ]
    mapped_by_page: dict[int, dict[str, Any]] = {}
    if answer_pages:
        mapping_res = map_answer_pages(vlm_cfg, answer_pages, question_paper)
        for item in mapping_res.get("pages") or []:
            mapped_by_page[int(item["page_number"])] = item

    page_results: list[dict[str, Any]] = []
    for p in pages:
        n = p["page_number"]
        cls_item = classified_map.get(n, {})
        ptype = cls_item.get("page_type", "unassigned")
        if n in mapped_by_page:
            m = mapped_by_page[n]
            qids = [str(q).strip() for q in (m.get("question_ids") or []) if str(q).strip()]
            ptype = m.get("page_type") or ptype
            conf = float(m.get("confidence") or 0.85)
            page_results.append({
                "page_number": n,
                "question_id": ", ".join(qids) if qids else None,
                "question_ids": qids,
                "page_type": ptype,
                "confidence": round(conf, 2),
                "detected_heading": m.get("detected_heading"),
                "ocr_engine": f"{vlm_cfg.provider}:{vlm_cfg.model}",
                "ocr_text": "",
                "review_required": conf < 0.75,
                "reason": m.get("region_note") or "Mapped by VLM against question paper.",
                "region_note": m.get("region_note") or "",
                "image_url": p["image_url"],
                "image_path": p["image_path"],
            })
        else:
            page_results.append({
                "page_number": n,
                "question_id": None,
                "question_ids": [],
                "page_type": ptype,
                "confidence": 0.95,
                "detected_heading": None,
                "ocr_engine": f"{vlm_cfg.provider}:{vlm_cfg.model}",
                "ocr_text": "",
                "review_required": False,
                "reason": cls_item.get("reason") or ptype,
                "region_note": cls_item.get("reason") or "",
                "image_url": p["image_url"],
                "image_path": p["image_path"],
            })

    # Stage 3: Evaluate Answers strictly based on the Question Paper
    evaluation = evaluate_from_question_paper(vlm_cfg, question_paper, page_results)

    # Strip local filesystem path before persisting result.json
    for p in page_results:
        p.pop("image_path", None)

    result: dict[str, Any] = {
        "job_id": job_id,
        "filename": pdf_path.name,
        "question_paper_filename": qp_pdf_path.name if qp_pdf_path else None,
        "page_count": len(page_results),
        "status": "evaluation_complete",
        "mode": f"vlm_{vlm_cfg.provider}",
        "warning": "AI evaluation generated from question paper and answer images. Verify suggested marks before final submission.",
        "student_info": student_info,
        "question_paper": question_paper,
        "evaluation": evaluation,
        "segments": _build_segments(page_results),
        "pages": page_results,
    }
    return recompute_evaluation_totals(result)


def re_evaluate_job(
    result: dict[str, Any],
    job_dir: Path,
    vlm_cfg: VLMConfig,
    qp_start_page: Optional[int] = None,
    qp_end_page: Optional[int] = None,
    answer_start_page: Optional[int] = None,
    remap_pages: bool = True,
) -> dict[str, Any]:
    """
    Re-run question-paper extraction, answer mapping, and/or evaluation on an
    already uploaded job without needing to re-upload the PDF.
    """
    if not vlm_cfg.is_configured:
        raise ValueError("VLM API key is required to run AI evaluation.")

    pages_dir = job_dir / "pages"
    qp_dir = job_dir / "qp_pages"

    # Reconstruct local image paths on pages
    pages = result.get("pages") or []
    for p in pages:
        n = p["page_number"]
        p["image_path"] = str(pages_dir / f"page_{n:03d}.jpg")

    qp_pages: list[dict[str, Any]] = []
    if qp_dir.exists() and any(qp_dir.glob("qp_*.jpg")):
        for idx, path in enumerate(sorted(qp_dir.glob("qp_*.jpg")), start=1):
            qp_pages.append({"page_number": idx, "image_path": str(path)})
    else:
        if qp_end_page is not None:
            qp_s = qp_start_page or 1
            for p in pages:
                n = p["page_number"]
                if qp_s <= n <= qp_end_page:
                    p["page_type"] = "question_paper"
                    p["question_id"] = None
                    p["question_ids"] = []
                elif answer_start_page is not None and n < answer_start_page:
                    p["page_type"] = "cover_page"
                    p["question_id"] = None
                    p["question_ids"] = []
                elif answer_start_page is not None and n >= answer_start_page:
                    p["page_type"] = "answer_page"
            qp_pages = [p for p in pages if qp_s <= p["page_number"] <= qp_end_page]
        else:
            qp_pages = [p for p in pages if p.get("page_type") == "question_paper"]

    if not qp_pages:
        cls = classify_document_pages(vlm_cfg, pages)
        result["student_info"] = cls.get("student_info") or result.get("student_info") or {}
        cls_by_num = {int(x["page_number"]): x for x in (cls.get("pages") or [])}
        for p in pages:
            c = cls_by_num.get(p["page_number"])
            if c:
                p["page_type"] = c.get("page_type", p.get("page_type"))
        qp_pages = [p for p in pages if p.get("page_type") == "question_paper"]

    if not qp_pages:
        raise ValueError("No Question Paper pages identified. Specify qp_end_page or mark question_paper pages.")

    question_paper = result.get("question_paper") or {}
    if not question_paper.get("sections") or qp_end_page is not None:
        question_paper = extract_question_paper(vlm_cfg, qp_pages)
        question_paper["qp_pages"] = [p["page_number"] for p in qp_pages]
        result["question_paper"] = question_paper

    if not result.get("student_info"):
        cover_pages = [p for p in pages if p.get("page_type") == "cover_page"]
        if cover_pages:
            cls = classify_document_pages(vlm_cfg, cover_pages)
            result["student_info"] = cls.get("student_info") or {}

    if remap_pages:
        answer_pages = [p for p in pages if p.get("page_type") not in ("question_paper", "cover_page", "blank_page")]
        if answer_pages:
            mapping_res = map_answer_pages(vlm_cfg, answer_pages, question_paper)
            mapped_by_num = {int(m["page_number"]): m for m in (mapping_res.get("pages") or [])}
            for p in pages:
                m = mapped_by_num.get(p["page_number"])
                if m:
                    qids = [str(q).strip() for q in (m.get("question_ids") or []) if str(q).strip()]
                    p["question_ids"] = qids
                    p["question_id"] = ", ".join(qids) if qids else None
                    p["page_type"] = m.get("page_type") or "answer_page"
                    p["confidence"] = round(float(m.get("confidence") or 0.85), 2)
                    p["detected_heading"] = m.get("detected_heading")
                    p["review_required"] = p["confidence"] < 0.75
                    p["reason"] = m.get("region_note") or "Mapped by VLM against question paper."
                    p["region_note"] = m.get("region_note") or ""
                    p["ocr_engine"] = f"{vlm_cfg.provider}:{vlm_cfg.model}"

    result["evaluation"] = evaluate_from_question_paper(vlm_cfg, question_paper, pages)
    for p in pages:
        p.pop("image_path", None)

    result["segments"] = _build_segments(pages)
    result["mode"] = f"vlm_{vlm_cfg.provider}"
    result["status"] = "evaluation_complete"
    result["warning"] = "AI evaluation generated from question paper and answer images. Verify suggested marks before final submission."
    return recompute_evaluation_totals(result)


def apply_mapping(result: dict[str, Any], updates: list[dict[str, Any]]) -> dict[str, Any]:
    by_page = {p["page_number"]: p for p in result["pages"]}
    for item in updates:
        n = item["page_number"]
        if n not in by_page:
            raise ValueError(f"Page {n} is outside this answer book.")
        p = by_page[n]
        qids = _parse_question_ids(item.get("question_id"))
        p["question_ids"] = qids
        p["question_id"] = ", ".join(qids) if qids else None

        explicit_type = item.get("page_type")
        if explicit_type in ("question_paper", "cover_page", "blank_page", "answer_page"):
            p["page_type"] = explicit_type
            if explicit_type in ("question_paper", "cover_page", "blank_page"):
                p["question_ids"] = []
                p["question_id"] = None
        else:
            p["page_type"] = "manual_assignment" if qids else "unassigned"

        p["confidence"] = 1.0
        p["review_required"] = False
        p["reason"] = "Manually confirmed/overridden by evaluator."
        if item.get("region_note"):
            p["region_note"] = item["region_note"]

    result["segments"] = _build_segments(result["pages"])
    result["status"] = "mapping_updated"
    return result


def apply_marks(result: dict[str, Any], updates: list[dict[str, Any]]) -> dict[str, Any]:
    """Allow an evaluator to manually update or confirm awarded marks per question."""
    evaluation = result.get("evaluation") or {}
    q_evals = evaluation.get("question_evaluations") or []
    by_qid = {_normalize_qid(str(item["question_id"])): item for item in q_evals}

    for upd in updates:
        key = _normalize_qid(str(upd["question_id"]))
        if key not in by_qid:
            raise ValueError(f"Question '{upd['question_id']}' not found in evaluation.")
        rec = by_qid[key]
        max_m = float(rec.get("max_marks") or 0.0)
        marks = float(upd["marks_awarded"])
        if marks < 0 or (max_m > 0 and marks > max_m):
            raise ValueError(f"Marks for {rec['question_id']} must be between 0 and {max_m}.")
        rec["marks_awarded"] = round(marks, 2)
        if upd.get("evaluation_remarks") is not None:
            rec["evaluation_remarks"] = upd["evaluation_remarks"]
        if upd.get("status") in ("evaluated", "unattempted"):
            rec["status"] = upd["status"]
        elif marks > 0 and rec["status"] == "unattempted":
            rec["status"] = "evaluated"
        rec["manually_confirmed"] = True
        rec["review_required"] = False

    result["status"] = "marks_confirmed"
    return recompute_evaluation_totals(result)
