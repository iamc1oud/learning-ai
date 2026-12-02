//! HTTP adapter: routes, request bodies and server-sent-event plumbing.
use crate::{
    domain::{Course, Patch},
    error::AppResult,
    links::Embed,
    llm::Provider,
    service::{CourseService, Event, Events},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    response::sse::{self, Sse},
    routing::{get, post},
};
use futures::{StreamExt, stream::BoxStream};
use serde::Deserialize;
use std::convert::Infallible;
use tokio::sync::mpsc;

pub fn router(svc: CourseService) -> Router {
    Router::new()
        .route("/api/models", get(models))
        .route("/api/courses", get(list).post(create))
        .route("/api/folders", get(folders).post(create_folder).patch(rename_folder).delete(delete_folder))
        .route("/api/courses/{id}", get(read).patch(update).delete(remove))
        .route("/api/courses/{id}/ask", post(ask))
        .route("/api/courses/{id}/embed", get(embed))
        .with_state(svc)
}

type EventStream = Sse<BoxStream<'static, Result<sse::Event, Infallible>>>;

#[derive(Deserialize)]
struct NewCourse {
    prompt: String,
    model: String,
}

#[derive(Deserialize)]
struct Ask {
    model: String,
    question: String,
    phase: Option<usize>,
    resource: Option<usize>,
}

async fn models(State(svc): State<CourseService>) -> Json<Vec<Provider>> {
    Json(svc.providers().await)
}

async fn list(State(svc): State<CourseService>) -> AppResult<Json<Vec<Course>>> {
    svc.list().await.map(Json)
}

async fn folders(State(svc): State<CourseService>) -> AppResult<Json<Vec<String>>> {
    svc.folders().await.map(Json)
}

#[derive(Deserialize)]
struct NewFolder {
    path: String,
}

async fn create_folder(State(svc): State<CourseService>, Json(b): Json<NewFolder>) -> AppResult<Json<Vec<String>>> {
    svc.create_folder(&b.path).await.map(Json)
}

#[derive(Deserialize)]
struct RenameFolder {
    from: String,
    to: String,
}

async fn rename_folder(State(svc): State<CourseService>, Json(b): Json<RenameFolder>) -> AppResult<Json<Vec<String>>> {
    svc.rename_folder(&b.from, &b.to).await.map(Json)
}

async fn delete_folder(State(svc): State<CourseService>, Query(b): Query<NewFolder>) -> AppResult<Json<Vec<String>>> {
    svc.delete_folder(&b.path).await.map(Json)
}

async fn read(State(svc): State<CourseService>, Path(id): Path<String>) -> AppResult<Json<Course>> {
    svc.get(&id).await.map(Json)
}

#[derive(Deserialize)]
struct EmbedQuery {
    phase: usize,
    resource: usize,
}

async fn embed(State(svc): State<CourseService>, Path(id): Path<String>, Query(q): Query<EmbedQuery>) -> AppResult<Json<Embed>> {
    svc.embed(&id, q.phase, q.resource).await.map(Json)
}

async fn update(State(svc): State<CourseService>, Path(id): Path<String>, Json(p): Json<Patch>) -> AppResult<Json<Course>> {
    svc.update(&id, p).await.map(Json)
}

async fn remove(State(svc): State<CourseService>, Path(id): Path<String>) -> AppResult<Json<()>> {
    svc.delete(&id).await.map(Json)
}

async fn create(State(svc): State<CourseService>, Json(b): Json<NewCourse>) -> EventStream {
    sse(|tx| async move { svc.generate(b.prompt, b.model, tx).await })
}

async fn ask(State(svc): State<CourseService>, Path(id): Path<String>, Json(a): Json<Ask>) -> AppResult<EventStream> {
    let prompt = svc.tutor_prompt(&id, a.phase, a.resource, &a.question).await?;
    Ok(sse(|tx| async move { svc.answer(a.model, prompt, tx).await }))
}

/// Runs `work` in the background and relays its events as SSE `data:` JSON; a failure becomes an `error` event.
fn sse<F>(work: impl FnOnce(Events) -> F) -> EventStream
where
    F: Future<Output = anyhow::Result<()>> + Send + 'static,
{
    let (tx, rx) = mpsc::channel(256);
    let fut = work(tx.clone());
    tokio::spawn(async move {
        if let Err(e) = fut.await {
            let _ = tx.send(Event::Error { text: e.to_string() }).await;
        }
    });
    Sse::new(futures::stream::unfold(rx, |mut rx| async move {
        let ev = rx.recv().await?;
        let data = serde_json::to_string(&ev).expect("events always serialize");
        Some((Ok(sse::Event::default().data(data)), rx))
    })
    .boxed())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::Usage,
        links::{Embed, LinkChecker},
        llm::{Chunk, ChunkStream, Llm},
        repo::{CourseRepo, MemoryRepo},
    };
    use axum::{body::Body, http::Request};
    use futures::{FutureExt, future::BoxFuture};
    use http_body_util::BodyExt;
    use serde_json::Value;
    use std::sync::Arc;
    use tower::ServiceExt;

    /// Replies with fixed text and usage, regardless of prompt.
    struct ScriptedLlm(&'static str);
    impl Llm for ScriptedLlm {
        fn stream(&self, model: &str, _: &str, _: &str) -> anyhow::Result<ChunkStream> {
            anyhow::ensure!(model.contains(':'), "model must be provider:model-id");
            let usage = Usage { input: 5, output: 7, thinking: 2, cached: 0 };
            Ok(futures::stream::iter([Chunk::Text(self.0.into()), Chunk::Usage(usage)].map(Ok)).boxed())
        }
        fn providers(&self) -> BoxFuture<'static, Vec<Provider>> {
            let p = Provider { id: "fake", label: "Fake", available: true, hint: None, models: vec!["fake:a".into(), "fake:b".into()] };
            async move { vec![p] }.boxed()
        }
    }

    /// URLs containing "dead" are dead.
    struct FakeLinks;
    impl LinkChecker for FakeLinks {
        fn alive(&self, url: String) -> BoxFuture<'static, bool> {
            async move { !url.contains("dead") }.boxed()
        }
        fn embed(&self, url: String) -> BoxFuture<'static, Embed> {
            async move { Embed { url: format!("embed:{url}"), ok: true, status: 200, ..Embed::default() } }.boxed()
        }
    }

    #[tokio::test]
    async fn models_lists_providers_from_catalog() {
        let (app, _) = app(REPLY);
        let (status, body) = call(&app, "GET", "/api/models", "").await;
        assert_eq!(status, 200);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v[0]["id"], "fake");
        assert_eq!(v[0]["available"], true);
        assert_eq!(v[0]["models"], serde_json::json!(["fake:a", "fake:b"]));
    }

    #[tokio::test]
    async fn embed_checks_only_the_courses_own_links() {
        let (app, _) = app(REPLY);
        let (_, body) = call(&app, "POST", "/api/courses", r#"{"prompt":"p","model":"openai:m"}"#).await;
        let id = events(&body).last().unwrap()["course"]["_id"].as_str().unwrap().to_owned();
        let (s, body) = call(&app, "GET", &format!("/api/courses/{id}/embed?phase=0&resource=0"), "").await;
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!((s, v["ok"].as_bool()), (200, Some(true)));
        assert!(v["url"].as_str().unwrap().starts_with("embed:"));
        assert_eq!(call(&app, "GET", &format!("/api/courses/{id}/embed?phase=0&resource=9"), "").await.0, 404);
    }

    const REPLY: &str = r#"{"title":"T","phases":[{"title":"P","resources":[
        {"title":"A","url":"http://ok"},{"title":"B","url":"http://dead"}]}]}"#;

    fn app(reply: &'static str) -> (Router, Arc<MemoryRepo>) {
        let repo = Arc::new(MemoryRepo::default());
        let svc = CourseService::new(repo.clone(), Arc::new(ScriptedLlm(reply)), Arc::new(FakeLinks));
        (router(svc), repo)
    }

    async fn call(app: &Router, method: &str, uri: &str, body: &str) -> (u16, String) {
        let req = Request::builder().method(method).uri(uri).header("content-type", "application/json");
        let res = app.clone().oneshot(req.body(Body::from(body.to_owned())).unwrap()).await.unwrap();
        let status = res.status().as_u16();
        (status, String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap())
    }

    fn events(body: &str) -> Vec<Value> {
        body.lines().filter_map(|l| l.strip_prefix("data: ")).map(|d| serde_json::from_str(d).unwrap()).collect()
    }

    #[tokio::test]
    async fn create_streams_progress_and_saves_checked_course() {
        let (app, repo) = app(REPLY);
        let (status, body) = call(&app, "POST", "/api/courses", r#"{"prompt":"learn x","model":"openai:m"}"#).await;
        assert_eq!(status, 200);
        let evs = events(&body);
        let types: Vec<_> = evs.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["status", "text", "usage", "status", "status", "status", "done"]);
        assert_eq!(evs[2]["usage"]["thinking"], 2);
        let course = &evs[6]["course"];
        assert_eq!((course["prompt"].as_str(), course["usage"]["input"].as_u64()), (Some("learn x"), Some(5)));
        let ok: Vec<_> = course["phases"][0]["resources"].as_array().unwrap().iter().map(|r| r["link_ok"].clone()).collect();
        assert_eq!(ok, [Value::Bool(true), Value::Bool(false)]);
        assert_eq!(repo.list().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn create_reports_failures_as_error_event() {
        let (app, repo) = app("not json");
        let (_, body) = call(&app, "POST", "/api/courses", r#"{"prompt":"p","model":"openai:m"}"#).await;
        assert_eq!(events(&body).last().unwrap(), &serde_json::json!({"type":"error","text":"model returned no JSON"}));
        let (_, body) = call(&app, "POST", "/api/courses", r#"{"prompt":"p","model":"nope"}"#).await;
        assert_eq!(events(&body).last().unwrap()["type"], "error");
        assert!(repo.list().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn crud_and_patch_rules() {
        let (app, _) = app(REPLY);
        let (_, body) = call(&app, "POST", "/api/courses", r#"{"prompt":"p","model":"openai:m"}"#).await;
        let id = events(&body).last().unwrap()["course"]["_id"].as_str().unwrap().to_owned();
        let url = format!("/api/courses/{id}");

        let (s, body) = call(&app, "PATCH", &url, r#"{"phase":0,"resource":1,"done":true,"note":"n"}"#).await;
        let c: Course = serde_json::from_str(&body).unwrap();
        assert_eq!((s, c.phases[0].resources[1].done, c.phases[0].resources[1].note.as_str()), (200, true, "n"));
        assert_eq!(call(&app, "PATCH", &url, "{}").await.0, 400);
        assert_eq!(call(&app, "PATCH", &url, r#"{"phase":3,"note":"x"}"#).await.0, 404);
        assert_eq!(call(&app, "GET", "/api/courses/missing", "").await.0, 404);
        assert_eq!(call(&app, "POST", "/api/courses/missing/ask", r#"{"model":"a:b","question":"q"}"#).await.0, 404);

        let (s, body) = call(&app, "POST", &format!("{url}/ask"), r#"{"model":"a:b","question":"q","phase":0}"#).await;
        let types: Vec<_> = events(&body).iter().map(|e| e["type"].as_str().unwrap().to_owned()).collect();
        assert_eq!((s, types), (200, vec!["status".into(), "text".into(), "usage".into(), "done".to_string()]));

        let (s, body) = call(&app, "POST", "/api/folders", r#"{"path":" AI / LLMs "}"#).await;
        assert_eq!((s, body.as_str()), (200, r#"["AI","AI/LLMs"]"#));
        assert_eq!(call(&app, "POST", "/api/folders", r#"{"path":" / "}"#).await.0, 400);
        call(&app, "PATCH", &url, r#"{"folder":"Rust/Async"}"#).await;
        call(&app, "PATCH", &url, r#"{"folder":""}"#).await;
        let (_, body) = call(&app, "GET", "/api/folders", "").await;
        assert_eq!(body, r#"["AI","AI/LLMs","Rust","Rust/Async"]"#, "empty folders persist after their course moves out");

        call(&app, "PATCH", &url, r#"{"folder":"AI/LLMs"}"#).await;
        assert_eq!(call(&app, "PATCH", "/api/folders", r#"{"from":"AI","to":"AI/sub"}"#).await.0, 400);
        let (_, body) = call(&app, "PATCH", "/api/folders", r#"{"from":"AI","to":"ML"}"#).await;
        assert_eq!(body, r#"["ML","ML/LLMs","Rust","Rust/Async"]"#);
        let folder = |body: String| serde_json::from_str::<Course>(&body).unwrap().folder;
        assert_eq!(folder(call(&app, "GET", &url, "").await.1), "ML/LLMs", "course follows its folder");
        let (_, body) = call(&app, "DELETE", "/api/folders?path=ML/LLMs", "").await;
        assert_eq!(body, r#"["ML","Rust","Rust/Async"]"#);
        assert_eq!(folder(call(&app, "GET", &url, "").await.1), "ML", "course moved up to parent, not deleted");

        assert_eq!(call(&app, "DELETE", &url, "").await.0, 200);
        assert_eq!(call(&app, "GET", &url, "").await.0, 404);
    }
}
