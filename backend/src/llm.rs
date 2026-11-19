//! LLM port and its rig adapter.
use crate::domain::Usage;
use futures::{StreamExt, stream::BoxStream};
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

pub trait Llm: Send + Sync {
    /// `model` is "provider:model-id", e.g. "anthropic:claude-sonnet-5-5", "openai:gpt-5.2", "ollama:llama3.2".
    fn stream(&self, model: &str, system: &str, prompt: &str) -> anyhow::Result<ChunkStream>;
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
}
