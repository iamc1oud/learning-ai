//! LLM port and its rig adapter.
use crate::domain::Usage;
use futures::{FutureExt, StreamExt, future::BoxFuture, stream::BoxStream};
use serde::Serialize;
use std::time::Duration;
use rig_core::{
    completion::CompletionRequest,
    operation::Completion,
    providers::{anthropic::Anthropic, ollama::Ollama, openai::OpenAI},
    streaming::{Item, StreamEvent, Streamed},
};

/// One piece of a streamed reply. `Usage` arrives once, last.
#[derive(Debug, Clone, PartialEq)]
pub enum Chunk {
    Text(String),
    Reasoning(String),
    Usage(Usage),
}

pub type ChunkStream = BoxStream<'static, anyhow::Result<Chunk>>;

/// A provider and the models it can serve right now.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Provider {
    pub id: &'static str,
    pub label: &'static str,
    /// Key set / server reachable.
    pub available: bool,
    /// Why it is unavailable, or how to add models.
    pub hint: Option<String>,
    /// Full ids, "provider:model-id".
    pub models: Vec<String>,
}

pub trait Llm: Send + Sync {
    /// `model` is "provider:model-id", e.g. "anthropic:claude-sonnet-5-5", "openai:gpt-5.2", "ollama:llama3.2".
    fn stream(&self, model: &str, system: &str, prompt: &str) -> anyhow::Result<ChunkStream>;
    fn providers(&self) -> BoxFuture<'static, Vec<Provider>>;
}

/// Anthropic / OpenAI / Ollama via rig; keys come from the providers' usual env vars.
pub struct RigLlm;

const MAX_TOKENS: u64 = 16_000;

impl Llm for RigLlm {
    fn stream(&self, model: &str, system: &str, prompt: &str) -> anyhow::Result<ChunkStream> {
        let (provider, id) = model
            .split_once(':')
            .ok_or_else(|| anyhow::anyhow!("model must be provider:model-id"))?;
        let req = CompletionRequest::new(prompt).preamble(system).max_tokens(MAX_TOKENS);
        Ok(match provider {
            "anthropic" => chunks(Anthropic::from_env()?.completion(id).stream(req)?),
            "openai" => chunks(OpenAI::from_env()?.completion(id).stream(req)?),
            "ollama" => chunks(Ollama::from_env()?.completion(id).stream(req)?),
            p => anyhow::bail!("unknown provider {p}"),
        })
    }

    fn providers(&self) -> BoxFuture<'static, Vec<Provider>> {
        async {
            vec![
                Self::hosted("anthropic", "Anthropic", "ANTHROPIC_API_KEY", ANTHROPIC_MODELS),
                Self::hosted("openai", "OpenAI", "OPENAI_API_KEY", OPENAI_MODELS),
                Self::ollama().await,
            ]
        }
        .boxed()
    }
}

const ANTHROPIC_MODELS: &[&str] = &["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
const OPENAI_MODELS: &[&str] = {
    use rig_core::providers::openai::{GPT_5_2, GPT_5_4_MINI, GPT_5_6, GPT_6_1_SOL};
    &[GPT_6_1_SOL, GPT_5_6, GPT_5_2, GPT_5_4_MINI]
};

impl RigLlm {
    fn hosted(id: &'static str, label: &'static str, key: &str, models: &[&str]) -> Provider {
        let available = std::env::var(key).is_ok_and(|k| !k.is_empty());
        Provider {
            id,
            label,
            available,
            hint: (!available).then(|| format!("Set {key} and restart the backend")),
            models: models.iter().map(|m| format!("{id}:{m}")).collect(),
        }
    }

    /// Asks the local Ollama server which models are pulled.
    async fn ollama() -> Provider {
        let base = std::env::var("OLLAMA_API_BASE_URL").unwrap_or_else(|_| "http://localhost:11434".into());
        let tags = async {
            let http = reqwest::Client::builder().timeout(Duration::from_secs(3)).build()?;
            ollama_models(&http.get(format!("{base}/api/tags")).send().await?.error_for_status()?.text().await?)
        };
        let (available, hint, models) = match tags.await {
            Ok(m) if m.is_empty() => (true, Some("No models pulled. Run `ollama pull qwen3:0.6b`".into()), m),
            Ok(m) => (true, None, m),
            Err(e) => (false, Some(format!("Ollama not reachable at {base}: {e}")), vec![]),
        };
        Provider { id: "ollama", label: "Ollama (local)", available, hint, models }
    }
}

/// `GET /api/tags` body → "ollama:<name>" ids.
fn ollama_models(tags: &str) -> anyhow::Result<Vec<String>> {
    #[derive(serde::Deserialize)]
    struct Tags {
        models: Vec<Tag>,
    }
    #[derive(serde::Deserialize)]
    struct Tag {
        name: String,
    }
    let t: Tags = serde_json::from_str(tags)?;
    Ok(t.models.into_iter().map(|m| format!("ollama:{}", m.name)).collect())
}

/// Text/reasoning deltas, then the final response folded into a `Usage` chunk.
fn chunks(s: Streamed<Completion>) -> ChunkStream {
    futures::stream::unfold(Some(s), |s| async move {
        let mut s = s?;
        loop {
            let chunk = match s.next().await {
                Some(Ok(Item::Event(StreamEvent::Text { text, .. }))) => Chunk::Text(text),
                Some(Ok(Item::Event(StreamEvent::Reasoning { text, .. }))) => Chunk::Reasoning(text),
                Some(Ok(_)) => continue,
                Some(Err(e)) => return Some((Err(e.into()), None)),
                None => {
                    let usage = s.finish().await.map(|r| {
                        let u = r.usage;
                        Chunk::Usage(Usage {
                            input: u.input_tokens.unwrap_or(0),
                            output: u.output_tokens.unwrap_or(0),
                            thinking: u.reasoning_tokens.unwrap_or(0),
                            cached: u.cached_input_tokens.unwrap_or(0),
                        })
                    });
                    return Some((usage.map_err(Into::into), None));
                }
            };
            return Some((Ok(chunk), Some(s)));
        }
    })
    .boxed()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_model_ids() {
        let err = |m| RigLlm.stream(m, "", "").err().unwrap().to_string();
        assert_eq!(err("nope"), "model must be provider:model-id");
        assert_eq!(err("foo:bar"), "unknown provider foo");
    }

    #[test]
    fn ollama_tags_become_model_ids() {
        let tags = r#"{"models":[{"name":"qwen3:0.6b"},{"name":"llama3.2:latest"}]}"#;
        assert_eq!(ollama_models(tags).unwrap(), ["ollama:qwen3:0.6b", "ollama:llama3.2:latest"]);
        assert!(ollama_models("garbage").is_err());
    }
}
