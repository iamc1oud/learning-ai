use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::sse::{Event, Sse},
    routing::{get, post},
};
use futures::{Stream, StreamExt, stream::BoxStream};
use mongodb::{
    Collection,
    bson::{Bson, doc, oid::ObjectId},
};
use rig_core::{
    completion::CompletionRequest,
    providers::{anthropic::Anthropic, ollama::Ollama, openai::OpenAI},
    operation::Completion,
    streaming::{Item, StreamEvent, Streamed},
};
use serde_json::{Value, json};
use std::convert::Infallible;
use tokio::sync::mpsc;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Resource {
    title: String,
    url: String,
    kind: String, // paper | video | code | article | book | course
    why: String,
    done: bool,
    note: String,
    link_ok: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Phase {
    title: String,
    weeks: String,
    goal: String,
    proof: String,
    note: String,
    resources: Vec<Resource>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Course {
    #[serde(rename = "_id")]
    id: String,
    prompt: String,
    model: String,
    title: String,
    summary: String,
    hours_per_week: u32,
    notes: String,
    created_at: i64,
    phases: Vec<Phase>,
    /// Tokens spent generating this course; None for courses made before tracking.
    usage: Option<Usage>,
    gen_secs: f32,
}

type Db = Collection<Course>;
type ApiResult<T> = Result<Json<T>, (StatusCode, String)>;

fn err(e: impl std::fmt::Display) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

/// Token counts for one generation. `output` includes `thinking` (providers bill reasoning as output).
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(default)]
struct Usage {
    input: u64,
    output: u64,
    thinking: u64,
    cached: u64,
}

/// ("text" | "reasoning", fragment as JSON string), then one ("usage", Usage as JSON) at the end.
type Chunks = BoxStream<'static, anyhow::Result<(&'static str, Value)>>;

/// Streams the reply as chunks.
/// `model` is "provider:model-id", e.g. "anthropic:claude-sonnet-5-5", "openai:gpt-5.2", "ollama:llama3.2".
fn llm_stream(model: &str, system: &str, prompt: &str) -> anyhow::Result<Chunks> {
    fn chunks(s: Streamed<Completion>) -> Chunks {
        futures::stream::unfold(Some(s), |s| async move {
            let mut s = s?;
            loop {
                let chunk = match s.next().await {
                    Some(Ok(Item::Event(StreamEvent::Text { text, .. }))) => ("text", Value::String(text)),
                    Some(Ok(Item::Event(StreamEvent::Reasoning { text, .. }))) => ("reasoning", Value::String(text)),
                    Some(Ok(_)) => continue,
                    Some(Err(e)) => return Some((Err(e.into()), None)),
                    // Reply ended: fold it into the final response to read token usage.
                    None => {
                        let usage = s.finish().await.map(|r| {
                            let u = r.usage;
                            json!(Usage {
                                input: u.input_tokens.unwrap_or(0),
                                output: u.output_tokens.unwrap_or(0),
                                thinking: u.reasoning_tokens.unwrap_or(0),
                                cached: u.cached_input_tokens.unwrap_or(0),
                            })
                        });
                        return Some((usage.map(|v| ("usage", v)).map_err(Into::into), None));
                    }
                };
                return Some((Ok(chunk), Some(s)));
            }
        })
        .boxed()
    }
    let (provider, id) = model
        .split_once(':')
        .ok_or_else(|| anyhow::anyhow!("model must be provider:model-id"))?;
    let req = CompletionRequest::new(prompt).preamble(system).max_tokens(16_000u64);
    Ok(match provider {
        "anthropic" => chunks(Anthropic::from_env()?.completion(id).stream(req)?),
        "openai" => chunks(OpenAI::from_env()?.completion(id).stream(req)?),
        "ollama" => chunks(Ollama::from_env()?.completion(id).stream(req)?),
        p => anyhow::bail!("unknown provider {p}"),
    })
}

type Tx = mpsc::Sender<Value>;

/// Runs `work` in the background and relays its events as SSE `data:` JSON lines.
/// When the client disconnects, sends fail and `work` stops at its next send.
fn sse<F>(work: impl FnOnce(Tx) -> F) -> Sse<impl Stream<Item = Result<Event, Infallible>>>
where
    F: Future<Output = anyhow::Result<()>> + Send + 'static,
{
    let (tx, rx) = mpsc::channel(256);
    let fut = work(tx.clone());
    tokio::spawn(async move {
        if let Err(e) = fut.await {
            let _ = tx.send(json!({"type": "error", "text": e.to_string()})).await;
        }
    });
    Sse::new(futures::stream::unfold(rx, |mut rx| async move {
        let v = rx.recv().await?;
        Some((Ok(Event::default().data(v.to_string())), rx))
    }))
}

/// Relays every chunk to the client and returns the full text reply plus token usage.
async fn relay(mut chunks: Chunks, tx: &Tx) -> anyhow::Result<(String, Usage)> {
    let (mut reply, mut usage) = (String::new(), Usage::default());
    while let Some(chunk) = chunks.next().await {
        let (kind, v) = chunk?;
        match kind {
            "usage" => {
                usage = serde_json::from_value(v.clone())?;
                tx.send(json!({"type": "usage", "usage": v})).await?;
            }
            _ => {
                if kind == "text" {
                    reply.push_str(v.as_str().unwrap_or_default());
                }
                tx.send(json!({"type": kind, "text": v})).await?;
            }
        }
    }
    Ok((reply, usage))
}

async fn status(tx: &Tx, text: impl Into<String>) -> anyhow::Result<()> {
    Ok(tx.send(json!({"type": "status", "text": text.into()})).await?)
}

const COURSE_SYSTEM: &str = r#"You design self-study courses. Reply with ONLY a JSON object, no prose, no code fences:
{"title": str, "summary": str, "hours_per_week": int,
 "phases": [{"title": str, "weeks": "e.g. 1-2", "goal": str,
   "proof": "a concrete thing the learner builds or measures to prove they finished this phase",
   "resources": [{"title": str, "url": str, "kind": "paper|video|code|article|book|course", "why": "one line"}]}]}
Rules: 5-9 phases ordered from fundamentals to advanced; 4-10 resources per phase; prefer canonical, long-lived
sources (arXiv abs pages, official docs, well-known GitHub repos, university courses). Only include URLs you are
confident exist. Respect any timeline or hours the learner states. Pretty-print the JSON with 2-space indentation."#;

/// Pull the JSON object out of a model reply that may wrap it in prose or ``` fences.
fn extract_json(s: &str) -> Option<&str> {
    let (a, b) = (s.find('{')?, s.rfind('}')?);
    (a < b).then(|| &s[a..=b])
}

/// LLMs invent URLs. Mark each as dead (404/410/unreachable) or alive. 403/429 count as alive: bot-blocking, not missing.
async fn check_links(phases: &mut [Phase], tx: &Tx) {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("Mozilla/5.0 (course-link-check)")
        .build()
        .unwrap();
    let mut set = tokio::task::JoinSet::new();
    for (i, p) in phases.iter().enumerate() {
        for (j, r) in p.resources.iter().enumerate() {
            let (http, url) = (http.clone(), r.url.clone());
            set.spawn(async move {
                let ok = match http.get(&url).send().await {
                    Ok(res) => !matches!(res.status().as_u16(), 404 | 410),
                    Err(_) => false,
                };
                (i, j, ok)
            });
        }
    }
    let total = set.len();
    while let Some(Ok((i, j, ok))) = set.join_next().await {
        phases[i].resources[j].link_ok = Some(ok);
        let _ = status(tx, format!("Checking links {}/{total}", total - set.len())).await;
    }
}

#[derive(Deserialize)]
struct NewCourse {
    prompt: String,
    model: String,
}

/// SSE: streams the model's output live, then link checks, then `{"type":"done","course":…}`.
async fn create_course(
    State(db): State<Db>,
    Json(body): Json<NewCourse>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    sse(|tx| async move {
        status(&tx, "Thinking").await?;
        let started = std::time::Instant::now();
        let (reply, usage) = relay(llm_stream(&body.model, COURSE_SYSTEM, &body.prompt)?, &tx).await?;
        status(&tx, "Parsing course").await?;
        let json = extract_json(&reply).ok_or_else(|| anyhow::anyhow!("model returned no JSON"))?;
        let mut course: Course = serde_json::from_str(json).map_err(|e| anyhow::anyhow!("bad course JSON: {e}"))?;
        course.id = ObjectId::new().to_hex();
        course.prompt = body.prompt;
        course.model = body.model;
        course.usage = Some(usage);
        course.gen_secs = started.elapsed().as_secs_f32();
        course.created_at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_secs() as i64;
        check_links(&mut course.phases, &tx).await;
        db.insert_one(&course).await?;
        tx.send(json!({"type": "done", "course": course})).await?;
        Ok(())
    })
}

async fn list_courses(State(db): State<Db>) -> ApiResult<Vec<Course>> {
    let mut cur = db.find(doc! {}).sort(doc! {"created_at": -1}).await.map_err(err)?;
    let mut out = vec![];
    while cur.advance().await.map_err(err)? {
        out.push(cur.deserialize_current().map_err(err)?);
    }
    Ok(Json(out))
}

async fn get_course(State(db): State<Db>, Path(id): Path<String>) -> ApiResult<Course> {
    db.find_one(doc! {"_id": &id})
        .await
        .map_err(err)?
        .map(Json)
        .ok_or((StatusCode::NOT_FOUND, "no such course".into()))
}

async fn delete_course(State(db): State<Db>, Path(id): Path<String>) -> ApiResult<()> {
    db.delete_one(doc! {"_id": &id}).await.map_err(err)?;
    Ok(Json(()))
}

/// Update one field. No phase → course notes; phase only → phase note; phase+resource → resource done/note.
#[derive(Deserialize)]
struct Patch {
    phase: Option<usize>,
    resource: Option<usize>,
    done: Option<bool>,
    note: Option<String>,
}

async fn patch_course(State(db): State<Db>, Path(id): Path<String>, Json(p): Json<Patch>) -> ApiResult<Course> {
    // Paths are built from typed indices only, so the client can't write arbitrary fields.
    let base = match (p.phase, p.resource) {
        (None, _) => String::new(),
        (Some(i), None) => format!("phases.{i}."),
        (Some(i), Some(j)) => format!("phases.{i}.resources.{j}."),
    };
    let mut set = doc! {};
    if let Some(note) = p.note {
        set.insert(if base.is_empty() { "notes".into() } else { format!("{base}note") }, note);
    }
    if let (Some(done), Some(_)) = (p.done, p.resource) {
        set.insert(format!("{base}done"), Bson::Boolean(done));
    }
    if set.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "nothing to update".into()));
    }
    db.update_one(doc! {"_id": &id}, doc! {"$set": set}).await.map_err(err)?;
    get_course(State(db), Path(id)).await
}

#[derive(Deserialize)]
struct Ask {
    model: String,
    question: String,
    phase: Option<usize>,
    resource: Option<usize>,
}

/// Tutor (SSE): answers with the course, current phase/resource and the learner's own notes as context.
async fn ask(
    State(db): State<Db>,
    Path(id): Path<String>,
    Json(a): Json<Ask>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, (StatusCode, String)> {
    let Json(c) = get_course(State(db), Path(id)).await?;
    let mut ctx = format!("Course: {}\n{}\nLearner's course notes:\n{}\n", c.title, c.summary, c.notes);
    if let Some(p) = a.phase.and_then(|i| c.phases.get(i)) {
        ctx += &format!("\nCurrent phase: {} — goal: {}\nPhase notes:\n{}\n", p.title, p.goal, p.note);
        if let Some(r) = a.resource.and_then(|j| p.resources.get(j)) {
            ctx += &format!("\nCurrent resource: {} ({}) {}\nLearner's notes on it:\n{}\n", r.title, r.kind, r.url, r.note);
        }
    }
    let system = "You are a patient tutor. Use the learner's notes to tailor your answer. Be concrete; use markdown.";
    Ok(sse(move |tx| async move {
        status(&tx, "Thinking").await?;
        relay(llm_stream(&a.model, system, &format!("{ctx}\nQuestion: {}", a.question))?, &tx).await?;
        tx.send(json!({"type": "done"})).await?;
        Ok(())
    }))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let uri = std::env::var("MONGODB_URI").unwrap_or("mongodb://localhost:27017".into());
    let db: Db = mongodb::Client::with_uri_str(uri).await?.database("learning").collection("courses");

    let app = Router::new()
        .route("/api/courses", get(list_courses).post(create_course))
        .route("/api/courses/{id}", get(get_course).patch(patch_course).delete(delete_course))
        .route("/api/courses/{id}/ask", post(ask))
        .with_state(db);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3001").await?;
    println!("api on http://127.0.0.1:3001");
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_fenced_json() {
        assert_eq!(extract_json("```json\n{\"a\":{\"b\":1}}\n```"), Some("{\"a\":{\"b\":1}}"));
        assert_eq!(extract_json("no json"), None);
        assert_eq!(extract_json("} {"), None);
        let c: Course = serde_json::from_str(r#"{"title":"t","phases":[{"title":"p","resources":[{"title":"r","url":"u"}]}]}"#).unwrap();
        assert!(!c.phases[0].resources[0].done);
    }
}
