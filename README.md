# Course Builder

Type what you want to learn → an LLM builds a phased course (goals, proofs, papers/videos/code) → track progress, keep notes per resource/phase/course, ask a tutor that reads your notes.

Stack: Rust (axum + rig) · MongoDB · React + Vite.

## Run

```sh
docker compose up -d                     # MongoDB on :27017
cd backend && cargo run                  # API on :3001
cd frontend && npm i && npm run dev      # UI on :5173
```

Provider keys (set the ones you use): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`. Ollama needs a running daemon (`OLLAMA_API_BASE_URL` to override) and a pulled model, e.g. `ollama pull llama3.2`.
Models are `provider:model-id`; edit `MODELS` in `frontend/src/App.tsx` to add more.

## API

| | |
|---|---|
| `POST /api/courses` `{prompt, model}` | SSE stream: generate + link-check + save |
| `GET /api/courses`, `GET/DELETE /api/courses/{id}` | |
| `PATCH /api/courses/{id}` `{phase?, resource?, done?, note?}` | no phase → course notes; phase → phase note; phase+resource → done/note |
| `POST /api/courses/{id}/ask` `{model, question, phase?, resource?}` | SSE stream: tutor with your notes as context |

Streaming endpoints send `data:` JSON events: `status`, `text`, `reasoning`, `usage`, `error`, `done` (with the course).

Generated links are checked on creation; 404/410/unreachable are flagged "link looks dead" in the UI.

## Backend layout

Ports-and-adapters; the service only sees traits, so it is tested without Mongo or an LLM (`cargo test`).

| `backend/src/` | |
|---|---|
| `main.rs` | wiring |
| `config.rs` | env: `MONGODB_URI`, `MONGODB_DB`, `BIND_ADDR` |
| `domain.rs` | `Course` model, LLM-reply parsing, patch rules, tutor prompt |
| `service.rs` | use cases + streamed `Event`s |
| `http.rs` | axum routes, SSE |
| `error.rs` | `AppError` → HTTP status |
| `llm.rs` / `repo.rs` / `links.rs` | ports + rig / MongoDB / HTTP adapters |
| `prompts.rs` | system prompts |

`ROADMAP.md` is a hand-written sample course (LLM inference engines).
