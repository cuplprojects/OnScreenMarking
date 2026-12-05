from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

from .pipeline import analyze_pdf, apply_mapping, apply_marks, re_evaluate_job
from .vlm import resolve_vlm_config

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UPLOADS = DATA / "uploads"
JOBS = DATA / "jobs"
for p in (UPLOADS, JOBS):
    p.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="OSM AI Processing & Evaluation Service",
    version="0.2.0",
    description="Question-paper-based answer book analysis, page-to-question mapping, and AI evaluation.",
)


class MappingItem(BaseModel):
    page_number: int = Field(ge=1)
    question_id: Optional[str] = None
    page_type: Optional[str] = None
    region_note: Optional[str] = None


class MappingUpdate(BaseModel):
    pages: list[MappingItem]


class MarkItem(BaseModel):
    question_id: str
    marks_awarded: float = Field(ge=0)
    evaluation_remarks: Optional[str] = None
    status: Optional[str] = None


class MarksUpdate(BaseModel):
    questions: list[MarkItem]


class EvaluateRequest(BaseModel):
    qp_start_page: Optional[int] = Field(default=None, ge=1)
    qp_end_page: Optional[int] = Field(default=None, ge=1)
    answer_start_page: Optional[int] = Field(default=None, ge=1)
    remap_pages: bool = True
    vlm_provider: Optional[str] = None
    vlm_model: Optional[str] = None
    api_key: Optional[str] = None


@app.get("/health")
def health():
    cfg = resolve_vlm_config()
    return {
        "status": "ok",
        "service": "osm-ai-processing-poc",
        "version": "0.2.0",
        "vlm_configured": cfg.is_configured,
        "vlm_provider": cfg.provider,
        "vlm_model": cfg.model or None,
    }


@app.get("/", response_class=HTMLResponse)
def home():
    return HTMLResponse((ROOT / "static" / "index.html").read_text(encoding="utf-8"))


@app.get("/api/jobs")
def list_jobs():
    items = []
    for job_dir in sorted(JOBS.iterdir(), key=lambda d: d.stat().st_mtime, reverse=True):
        res_path = job_dir / "result.json"
        if not res_path.exists():
            continue
        try:
            data = json.loads(res_path.read_text(encoding="utf-8"))
            ev = data.get("evaluation") or {}
            items.append({
                "job_id": data.get("job_id", job_dir.name),
                "filename": data.get("filename"),
                "page_count": data.get("page_count"),
                "status": data.get("status"),
                "total_marks_awarded": ev.get("total_marks_awarded"),
                "total_max_marks": ev.get("total_max_marks"),
                "result_status": ev.get("result_status"),
            })
        except Exception:
            continue
    return {"jobs": items}


@app.post("/api/analyze")
async def analyze(
    file: UploadFile = File(...),
    question_paper_file: Optional[UploadFile] = File(default=None),
    qp_start_page: Optional[int] = Form(default=None),
    qp_end_page: Optional[int] = Form(default=None),
    answer_start_page: Optional[int] = Form(default=None),
    vlm_provider: Optional[str] = Form(default=None),
    vlm_model: Optional[str] = Form(default=None),
    api_key: Optional[str] = Form(default=None),
    x_api_key: Optional[str] = Header(default=None),
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Please upload a PDF file.")
    if qp_start_page and qp_end_page and qp_start_page > qp_end_page:
        raise HTTPException(400, "qp_start_page cannot be greater than qp_end_page.")
    if qp_end_page and answer_start_page and answer_start_page <= qp_end_page:
        raise HTTPException(400, "answer_start_page must be greater than qp_end_page.")

    job_id = str(uuid.uuid4())
    pdf_path = UPLOADS / f"{job_id}.pdf"
    with pdf_path.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    qp_pdf_path: Optional[Path] = None
    if question_paper_file and question_paper_file.filename:
        if not question_paper_file.filename.lower().endswith(".pdf"):
            pdf_path.unlink(missing_ok=True)
            raise HTTPException(400, "Question paper file must be a PDF.")
        qp_pdf_path = UPLOADS / f"{job_id}_qp.pdf"
        with qp_pdf_path.open("wb") as out:
            shutil.copyfileobj(question_paper_file.file, out)

    vlm_cfg = resolve_vlm_config(
        provider=vlm_provider,
        api_key=api_key or x_api_key,
        model=vlm_model,
    )

    try:
        result = analyze_pdf(
            pdf_path=pdf_path,
            job_id=job_id,
            out_dir=JOBS / job_id,
            qp_pdf_path=qp_pdf_path,
            qp_start_page=qp_start_page,
            qp_end_page=qp_end_page,
            answer_start_page=answer_start_page,
            vlm_cfg=vlm_cfg,
        )
        (JOBS / job_id / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        return result
    except ValueError as exc:
        shutil.rmtree(JOBS / job_id, ignore_errors=True)
        pdf_path.unlink(missing_ok=True)
        if qp_pdf_path:
            qp_pdf_path.unlink(missing_ok=True)
        raise HTTPException(400, str(exc))
    except Exception as exc:
        shutil.rmtree(JOBS / job_id, ignore_errors=True)
        pdf_path.unlink(missing_ok=True)
        if qp_pdf_path:
            qp_pdf_path.unlink(missing_ok=True)
        raise HTTPException(500, f"Analysis failed: {exc}")


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    path = JOBS / job_id / "result.json"
    if not path.exists():
        raise HTTPException(404, "Job not found.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/jobs/{job_id}/pages/{page_number}/image")
def page_image(job_id: str, page_number: int):
    path = JOBS / job_id / "pages" / f"page_{page_number:03d}.jpg"
    if not path.exists():
        raise HTTPException(404, "Page image not found.")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/api/jobs/{job_id}/qp-pages/{page_number}/image")
def qp_page_image(job_id: str, page_number: int):
    path = JOBS / job_id / "qp_pages" / f"qp_{page_number:03d}.jpg"
    if not path.exists():
        raise HTTPException(404, "Question paper page image not found.")
    return FileResponse(path, media_type="image/jpeg")


@app.post("/api/jobs/{job_id}/evaluate")
def evaluate_job(
    job_id: str,
    body: EvaluateRequest,
    x_api_key: Optional[str] = Header(default=None),
):
    job_dir = JOBS / job_id
    path = job_dir / "result.json"
    if not path.exists():
        raise HTTPException(404, "Job not found.")

    vlm_cfg = resolve_vlm_config(
        provider=body.vlm_provider,
        api_key=body.api_key or x_api_key,
        model=body.vlm_model,
    )
    if not vlm_cfg.is_configured:
        raise HTTPException(
            400,
            "No VLM API key configured. Set GEMINI_API_KEY in .env or provide an API key in the request.",
        )

    result = json.loads(path.read_text(encoding="utf-8"))
    try:
        result = re_evaluate_job(
            result=result,
            job_dir=job_dir,
            vlm_cfg=vlm_cfg,
            qp_start_page=body.qp_start_page,
            qp_end_page=body.qp_end_page,
            answer_start_page=body.answer_start_page,
            remap_pages=body.remap_pages,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(500, f"Evaluation failed: {exc}")

    path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    return result


@app.post("/api/jobs/{job_id}/mapping")
def update_mapping(job_id: str, body: MappingUpdate):
    path = JOBS / job_id / "result.json"
    if not path.exists():
        raise HTTPException(404, "Job not found.")
    result = json.loads(path.read_text(encoding="utf-8"))
    try:
        result = apply_mapping(result, [x.model_dump() for x in body.pages])
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    return result


@app.post("/api/jobs/{job_id}/marks")
def update_marks(job_id: str, body: MarksUpdate):
    path = JOBS / job_id / "result.json"
    if not path.exists():
        raise HTTPException(404, "Job not found.")
    result = json.loads(path.read_text(encoding="utf-8"))
    try:
        result = apply_marks(result, [x.model_dump() for x in body.questions])
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    return result


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
