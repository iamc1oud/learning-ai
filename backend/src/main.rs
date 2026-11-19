mod config;
mod domain;
mod error;
mod http;
mod links;
mod llm;
mod prompts;
mod repo;
mod service;

use config::Config;
use links::HttpLinkChecker;
use llm::RigLlm;
use repo::MongoCourseRepo;
use service::CourseService;
use std::sync::Arc;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cfg = Config::from_env()?;
    let courses = mongodb::Client::with_uri_str(&cfg.mongo_uri).await?.database(&cfg.mongo_db).collection("courses");
    let svc = CourseService::new(
        Arc::new(MongoCourseRepo::new(courses)),
        Arc::new(RigLlm),
        Arc::new(HttpLinkChecker::new()?),
    );
    let listener = tokio::net::TcpListener::bind(cfg.bind).await?;
    println!("api on http://{}", cfg.bind);
    axum::serve(listener, http::router(svc)).await?;
    Ok(())
}
