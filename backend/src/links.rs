//! Link-checker port and its HTTP adapter. LLMs invent URLs; this catches the dead ones.
use futures::{FutureExt, future::BoxFuture};
use serde::Serialize;
use std::time::Duration;

pub trait LinkChecker: Send + Sync {
    fn alive(&self, url: String) -> BoxFuture<'static, bool>;
    /// Whether the page may be shown in an iframe, and the URL to frame.
    fn embed(&self, url: String) -> BoxFuture<'static, Embed>;
}

#[derive(Debug, Default, Serialize)]
pub struct Embed {
    pub url: String,
    pub ok: bool,
    /// Chrome's PDF viewer refuses to run inside a sandboxed iframe, so the client drops the sandbox for these.
    pub pdf: bool,
    /// HTTP status of the page; 0 when unreachable. Lets the client tell "broken link" from "refuses framing".
    pub status: u16,
    /// For live HTML pages that refuse framing: the page source, for the client to show in reader view.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
}

/// Pages larger than this are left to "open in new tab"; reader view would be slow and they're rarely articles.
const READER_MAX_BYTES: usize = 3 << 20;

fn wants_reader(ok: bool, status: u16, content_type: Option<&str>) -> bool {
    !ok && (200..300).contains(&status) && content_type.is_some_and(|c| c.to_ascii_lowercase().contains("text/html"))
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
    if !is_youtube_host(u.host_str()) && u.host_str() != Some("youtu.be") {
        return url.to_owned();
    }
    let embed = |id: &str| format!("https://www.youtube.com/embed/{id}");
    let mut seg = u.path_segments().into_iter().flatten().filter(|s| !s.is_empty());
    let first = seg.next().unwrap_or_default();
    let q = |key: &str| u.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned()).filter(|v| !v.is_empty());
    match (u.host_str(), first) {
        (Some("youtu.be"), id) if !id.is_empty() => embed(id),
        (_, "watch") => q("v").map_or_else(|| url.to_owned(), |id| embed(&id)),
        (_, "shorts" | "live" | "embed") => seg.next().map_or_else(|| url.to_owned(), embed),
        (_, "playlist") => q("list").map_or_else(|| url.to_owned(), |l| format!("https://www.youtube.com/embed/videoseries?list={l}")),
        _ => url.to_owned(),
    }
}

fn is_youtube_host(h: Option<&str>) -> bool {
    matches!(h, Some("www.youtube.com" | "youtube.com" | "m.youtube.com"))
}

/// Channel pages (`/@handle`, `/channel/…`, `/c/…`, `/user/…`) can't be framed; their uploads playlist can.
fn is_youtube_channel(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| {
        let p = u.path();
        is_youtube_host(u.host_str()) && (p.starts_with("/@") || ["/channel/", "/c/", "/user/"].iter().any(|x| p.starts_with(x)))
    })
}

/// A channel's uploads playlist is its id with `UC` swapped for `UU`; the id comes from the page's canonical link.
fn channel_uploads(html: &str) -> Option<String> {
    let at = html.find(r#"rel="canonical" href="https://www.youtube.com/channel/UC"#)?;
    let id: String = html[at..].split("/channel/UC").nth(1)?.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    (!id.is_empty()).then(|| format!("https://www.youtube.com/embed/videoseries?list=UU{id}"))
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
            let mut url = frame_url(&url);
            if is_youtube_channel(&url) {
                let Ok(r) = http.get(&url).send().await else { return Embed { url, ..Embed::default() } };
                let status = r.status().as_u16();
                match r.text().await.ok().as_deref().and_then(channel_uploads) {
                    Some(list) => url = list,
                    None => return Embed { url, status, ..Embed::default() },
                }
            }
            let Ok(r) = http.get(&url).send().await else { return Embed { url, ..Embed::default() } };
            let status = r.status().as_u16();
            let h = |n| r.headers().get(n).and_then(|v| v.to_str().ok()).map(str::to_owned);
            let (xfo, csp, ctype) = (h("x-frame-options"), h("content-security-policy"), h("content-type"));
            let ok = !is_dead(status) && allows_framing(xfo.as_deref(), csp.as_deref());
            let pdf = is_pdf(ctype.as_deref());
            let html = if wants_reader(ok, status, ctype.as_deref()) && r.content_length().is_none_or(|n| n as usize <= READER_MAX_BYTES) {
                r.text().await.ok().filter(|t| t.len() <= READER_MAX_BYTES)
            } else {
                None
            };
            Embed { url, ok, pdf, status, html }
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
    fn youtube_shorts_live_playlists_become_embeds() {
        use super::frame_url as u;
        assert_eq!(u("https://www.youtube.com/shorts/abc123"), "https://www.youtube.com/embed/abc123");
        assert_eq!(u("https://www.youtube.com/live/abc123?si=x"), "https://www.youtube.com/embed/abc123");
        assert_eq!(u("https://www.youtube.com/playlist?list=PL1"), "https://www.youtube.com/embed/videoseries?list=PL1");
        assert_eq!(u("https://www.youtube.com/watch?v=abc&list=PL1"), "https://www.youtube.com/embed/abc");
    }

    #[test]
    fn youtube_channel_pages_resolve_to_uploads_playlist() {
        use super::{channel_uploads as up, is_youtube_channel as ch};
        assert!(ch("https://www.youtube.com/@Confluent/videos") && ch("https://youtube.com/channel/UCx") && ch("https://www.youtube.com/c/Foo"));
        assert!(!ch("https://www.youtube.com/watch?v=a") && !ch("https://github.com/@x"));
        let html = r#"<head><link rel="canonical" href="https://www.youtube.com/channel/UCmZz-Gj3caLLzEWBtbYUXaA"></head>"#;
        assert_eq!(up(html).as_deref(), Some("https://www.youtube.com/embed/videoseries?list=UUmZz-Gj3caLLzEWBtbYUXaA"));
        assert_eq!(up("<html>no canonical</html>"), None);
    }

    #[test]
    fn blocked_live_html_pages_get_reader_copy() {
        use super::wants_reader as w;
        assert!(w(false, 200, Some("text/html; charset=utf-8")));
        assert!(!w(true, 200, Some("text/html")), "frameable pages need no copy");
        assert!(!w(false, 404, Some("text/html")) && !w(false, 403, Some("text/html")), "error pages are not content");
        assert!(!w(false, 200, Some("application/pdf")) && !w(false, 200, None));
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
