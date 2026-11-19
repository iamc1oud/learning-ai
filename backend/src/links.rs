//! Link-checker port and its HTTP adapter. LLMs invent URLs; this catches the dead ones.
use futures::{FutureExt, future::BoxFuture};
use serde::Serialize;
use std::time::Duration;

pub trait LinkChecker: Send + Sync {
    fn alive(&self, url: String) -> BoxFuture<'static, bool>;
    /// Whether the page may be shown in an iframe, and the URL to frame.
    fn embed(&self, url: String) -> BoxFuture<'static, Embed>;
}

#[derive(Debug, Serialize)]
pub struct Embed {
    pub url: String,
    pub ok: bool,
    /// Chrome's PDF viewer refuses to run inside a sandboxed iframe, so the client drops the sandbox for these.
    pub pdf: bool,
}

fn is_pdf(content_type: Option<&str>) -> bool {
    content_type.is_some_and(|c| c.trim_start().to_ascii_lowercase().starts_with("application/pdf"))
}

/// `X-Frame-Options` DENY/SAMEORIGIN or a `frame-ancestors` without `*` blocks third-party framing.
fn allows_framing(x_frame_options: Option<&str>, csp: Option<&str>) -> bool {
    let xfo_ok = x_frame_options.is_none_or(|v| v.trim().is_empty());
    let csp_ok = csp
        .and_then(|c| c.split(';').map(str::trim).find(|d| d.to_ascii_lowercase().starts_with("frame-ancestors")))
        .is_none_or(|d| d.split_whitespace().skip(1).any(|s| s == "*"));
    xfo_ok && csp_ok
}

/// YouTube watch pages and arXiv abstracts refuse framing; the /embed/ player and the PDF do not.
fn frame_url(url: &str) -> String {
    let Ok(u) = reqwest::Url::parse(url) else { return url.to_owned() };
    if u.host_str() == Some("arxiv.org") && u.path().starts_with("/abs/") {
        return format!("https://arxiv.org/pdf/{}", &u.path()[5..]);
    }
    let id = match u.host_str() {
        Some("www.youtube.com" | "youtube.com" | "m.youtube.com") if u.path() == "/watch" => {
            u.query_pairs().find(|(k, _)| k == "v").map(|(_, v)| v.into_owned())
        }
        Some("youtu.be") => u.path_segments().and_then(|mut s| s.next()).map(str::to_owned),
        _ => None,
    };
    id.filter(|i| !i.is_empty()).map_or_else(|| url.to_owned(), |i| format!("https://www.youtube.com/embed/{i}"))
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

    fn embed(&self, url: String) -> BoxFuture<'static, Embed> {
        let http = self.0.clone();
        async move {
            let url = frame_url(&url);
            let (ok, pdf) = match http.get(&url).send().await {
                Ok(r) => {
                    let h = |n| r.headers().get(n).and_then(|v| v.to_str().ok());
                    let ok = !is_dead(r.status().as_u16()) && allows_framing(h("x-frame-options"), h("content-security-policy"));
                    (ok, is_pdf(h("content-type")))
                }
                Err(_) => (false, false),
            };
            Embed { url, ok, pdf }
        }
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_gone_statuses_are_dead() {
        assert!(super::is_dead(404) && super::is_dead(410));
        assert!(![200, 301, 403, 429, 500].into_iter().any(super::is_dead));
    }

    #[test]
    fn pdf_detected_from_content_type() {
        assert!(super::is_pdf(Some("application/pdf")) && super::is_pdf(Some("Application/PDF; qs=1")));
        assert!(!super::is_pdf(Some("text/html")) && !super::is_pdf(None));
    }

    #[test]
    fn framing_headers_decide_embeddability() {
        use super::allows_framing as f;
        assert!(f(None, None));
        assert!(!f(Some("DENY"), None) && !f(Some("sameorigin"), None));
        assert!(!f(None, Some("default-src 'self'; frame-ancestors 'self'")));
        assert!(!f(None, Some("frame-ancestors 'none'")));
        assert!(f(None, Some("frame-ancestors *")));
        assert!(f(None, Some("default-src 'self'")));
    }

    #[test]
    fn youtube_and_arxiv_links_become_frameable() {
        use super::frame_url as u;
        assert_eq!(u("https://www.youtube.com/watch?v=abc123&t=5"), "https://www.youtube.com/embed/abc123");
        assert_eq!(u("https://youtu.be/abc123"), "https://www.youtube.com/embed/abc123");
        assert_eq!(u("https://arxiv.org/abs/1706.03762v7"), "https://arxiv.org/pdf/1706.03762v7");
        assert_eq!(u("https://github.com/x/y"), "https://github.com/x/y");
    }
}
