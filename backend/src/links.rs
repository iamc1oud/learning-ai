//! Link-checker port and its HTTP adapter. LLMs invent URLs; this catches the dead ones.
use futures::{FutureExt, future::BoxFuture};
use std::time::Duration;

pub trait LinkChecker: Send + Sync {
    fn alive(&self, url: String) -> BoxFuture<'static, bool>;
}

pub struct HttpLinkChecker(reqwest::Client);

impl HttpLinkChecker {
    pub fn new() -> anyhow::Result<Self> {
        Ok(Self(
            reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .user_agent("Mozilla/5.0 (course-link-check)")
                .build()?,
        ))
    }
}

/// Only 404/410 mean missing; 403/429 are bot-blocking, not dead links.
fn is_dead(status: u16) -> bool {
    matches!(status, 404 | 410)
}

impl LinkChecker for HttpLinkChecker {
    fn alive(&self, url: String) -> BoxFuture<'static, bool> {
        let http = self.0.clone();
        async move { http.get(&url).send().await.is_ok_and(|r| !is_dead(r.status().as_u16())) }.boxed()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_gone_statuses_are_dead() {
        assert!(super::is_dead(404) && super::is_dead(410));
        assert!(![200, 301, 403, 429, 500].into_iter().any(super::is_dead));
    }
}
