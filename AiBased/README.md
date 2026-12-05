# OSM AI Processing & Evaluation Service

A standalone Python/FastAPI service for question-paper-based answer book analysis and AI evaluation:
PDF ingestion, page rendering, Question Paper extraction, page-to-question mapping (including multi-question pages and continuations), AI evaluation strictly based on the Question Paper, section optionality rules (e.g., "Best 4 of 6"), and human evaluator review/confirmation.

## What it does

1. Accepts either:
   - A **combined PDF** containing the Question Paper, Cover/OMR sheet, and handwritten Student Answers (auto-detected or guided via `qp_start_page`, `qp_end_page`, `answer_start_page`), **or**
   - Separate **Answer Book PDF** (`file`) and **Question Paper PDF** (`question_paper_file`).
2. Renders every PDF page to JPEG images.
3. Extracts the structured Question Paper (sections, instructions, required attempt counts, questions, max marks, expected answer keys).
4. Maps answer pages to exact Question Paper IDs (supporting multiple questions per page and multi-page answers).
5. Evaluates each attempted question against the Question Paper using a multimodal Vision-Language Model (Google Gemini or OpenAI-compatible Vision API such as Ollama), enforces section optionality limits, and computes total marks and pass/fail status.
6. Provides a browser UI to inspect/rotate pages, adjust page-to-question mappings, review/override awarded marks, and re-run evaluation on existing jobs.

## Configuration (AI Vision Model)

Create `AiBased/.env` (or set environment variables) with your VLM provider key:

```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
```

Or use an OpenAI-compatible / local Ollama vision endpoint:

```env
VLM_PROVIDER=openai
VLM_BASE_URL=http://127.0.0.1:11434/v1
VLM_MODEL=qwen2.5vl
OPENAI_API_KEY=ollama
```

You can also enter an API key directly in the browser UI for a single session (it is not saved to disk). If no VLM key is configured, the service falls back to rendering pages and heuristic/OCR mapping without fabricating marks.

## Run on Windows

From `D:\OnScreenMarking\AiBased`:

```powershell
py -m app.main
```

Or with uvicorn:

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000

## API

- `GET /health` — health check & VLM configuration status
- `GET /` — browser evaluation UI
- `GET /api/jobs` — list existing evaluation jobs
- `POST /api/analyze` — multipart upload (`file`, optional `question_paper_file`, `qp_start_page`, `qp_end_page`, `answer_start_page`, `vlm_provider`, `vlm_model`, `api_key`)
- `GET /api/jobs/{job_id}` — retrieve job JSON
- `POST /api/jobs/{job_id}/evaluate` — run or re-run AI evaluation on an existing job
- `GET /api/jobs/{job_id}/pages/{page_number}/image` — rendered answer/combined page
- `GET /api/jobs/{job_id}/qp-pages/{page_number}/image` — rendered separate question paper page
- `POST /api/jobs/{job_id}/mapping` — manually correct page mapping
- `POST /api/jobs/{job_id}/marks` — manually confirm/override awarded marks per question
