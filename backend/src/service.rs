//! Use cases: generate a course, answer a tutor question, read and edit courses.
use crate::{
    domain::{Course, Patch, Usage},
    error::{AppError, AppResult},
    links::{Embed, LinkChecker},
    llm::{Chunk, ChunkStream, Llm, Provider},
    prompts::{COURSE_SYSTEM, TUTOR_SYSTEM},
    repo::CourseRepo,
};
use futures::{StreamExt, stream};
use mongodb::bson::oid::ObjectId;
use serde::Serialize;
use std::{sync::Arc, time::Instant};
use tokio::sync::mpsc;

/// Progress events streamed to the client while a generation runs.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Status { text: String },
    Text { text: String },
    Reasoning { text: String },
    Usage { usage: Usage },
    Error { text: String },
    Done {
        #[serde(skip_serializing_if = "Option::is_none")]
        course: Option<Box<Course>>,
    },
}

/// Fails once the client has gone away, which stops the work at its next send.
pub type Events = mpsc::Sender<Event>;

const LINK_CHECK_CONCURRENCY: usize = 16;

#[derive(Clone)]
pub struct CourseService {
    repo: Arc<dyn CourseRepo>,
    llm: Arc<dyn Llm>,
    links: Arc<dyn LinkChecker>,
}

impl CourseService {
    pub fn new(repo: Arc<dyn CourseRepo>, llm: Arc<dyn Llm>, links: Arc<dyn LinkChecker>) -> Self {
        Self { repo, llm, links }
    }

    pub async fn providers(&self) -> Vec<Provider> {
        self.llm.providers().await
    }

    pub async fn list(&self) -> AppResult<Vec<Course>> {
        Ok(self.repo.list().await?)
    }

    pub async fn get(&self, id: &str) -> AppResult<Course> {
        self.repo.get(id).await?.ok_or(AppError::NotFound("no such course"))
    }

    pub async fn update(&self, id: &str, patch: Patch) -> AppResult<Course> {
        let mut course = self.get(id).await?;
        course.apply(patch)?;
        self.repo.save(&course).await?;
        Ok(course)
    }

    /// Embeddability of one of the course's own links (never an arbitrary URL, so no open proxy).
    pub async fn embed(&self, id: &str, phase: usize, resource: usize) -> AppResult<Embed> {
        let course = self.get(id).await?;
        let r = course.phases.get(phase).and_then(|p| p.resources.get(resource)).ok_or(AppError::NotFound("resource"))?;
        Ok(self.links.embed(r.url.clone()).await)
    }

    pub async fn delete(&self, id: &str) -> AppResult<()> {
        Ok(self.repo.delete(id).await?)
    }

    /// Streams the model's output, parses it, checks links, saves, then sends `Done` with the course.
    pub async fn generate(&self, prompt: String, model: String, tx: Events) -> anyhow::Result<()> {
        status(&tx, "Thinking").await?;
        let started = Instant::now();
        let (reply, usage) = relay(self.llm.stream(&model, COURSE_SYSTEM, &prompt)?, &tx).await?;
        status(&tx, "Parsing course").await?;
        let mut course = Course::from_llm_reply(&reply)?;
        course.id = ObjectId::new().to_hex();
        course.prompt = prompt;
        course.model = model;
        course.usage = Some(usage);
        course.gen_secs = started.elapsed().as_secs_f32();
        course.created_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs() as i64;
        self.check_links(&mut course, &tx).await;
        self.repo.save(&course).await?;
        tx.send(Event::Done { course: Some(Box::new(course)) }).await?;
        Ok(())
    }

    /// Builds the tutor prompt up front so a missing course is a 404, not a stream error.
    pub async fn tutor_prompt(&self, id: &str, phase: Option<usize>, resource: Option<usize>, question: &str) -> AppResult<String> {
        Ok(self.get(id).await?.tutor_prompt(phase, resource, question))
    }

    pub async fn answer(&self, model: String, prompt: String, tx: Events) -> anyhow::Result<()> {
        status(&tx, "Thinking").await?;
        relay(self.llm.stream(&model, TUTOR_SYSTEM, &prompt)?, &tx).await?;
        tx.send(Event::Done { course: None }).await?;
        Ok(())
    }

    async fn check_links(&self, course: &mut Course, tx: &Events) {
        let jobs: Vec<_> = course
            .phases
            .iter()
            .enumerate()
            .flat_map(|(i, p)| p.resources.iter().enumerate().map(move |(j, r)| (i, j, r.url.clone())))
            .collect();
        let total = jobs.len();
        let mut results = stream::iter(jobs)
            .map(|(i, j, url)| self.links.alive(url).map(move |ok| (i, j, ok)))
            .buffer_unordered(LINK_CHECK_CONCURRENCY);
        let mut checked = 0;
        while let Some((i, j, ok)) = results.next().await {
            course.phases[i].resources[j].link_ok = Some(ok);
            checked += 1;
            let _ = status(tx, format!("Checking links {checked}/{total}")).await;
        }
    }
}

use futures::FutureExt;

async fn status(tx: &Events, text: impl Into<String>) -> anyhow::Result<()> {
    Ok(tx.send(Event::Status { text: text.into() }).await?)
}

/// Forwards every chunk to the client; returns the full text reply and token usage.
async fn relay(mut chunks: ChunkStream, tx: &Events) -> anyhow::Result<(String, Usage)> {
    let (mut reply, mut usage) = (String::new(), Usage::default());
    while let Some(chunk) = chunks.next().await {
        let event = match chunk? {
            Chunk::Text(text) => {
                reply.push_str(&text);
                Event::Text { text }
            }
            Chunk::Reasoning(text) => Event::Reasoning { text },
            Chunk::Usage(u) => {
                usage = u;
                Event::Usage { usage: u }
            }
        };
        tx.send(event).await?;
    }
    Ok((reply, usage))
}
