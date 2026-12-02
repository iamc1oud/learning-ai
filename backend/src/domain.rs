//! Course model and the rules for changing it. No I/O here.
use crate::error::{AppError, AppResult, bad_request};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Resource {
    pub title: String,
    pub url: String,
    pub kind: String, // paper | video | code | article | book | course
    pub why: String,
    pub done: bool,
    pub note: String,
    /// None until checked; false = 404/410/unreachable.
    pub link_ok: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Phase {
    pub title: String,
    pub weeks: String,
    pub goal: String,
    pub proof: String,
    pub note: String,
    pub resources: Vec<Resource>,
}

/// Token counts for one generation. `output` includes `thinking` (providers bill reasoning as output).
#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub thinking: u64,
    pub cached: u64,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Course {
    #[serde(rename = "_id")]
    pub id: String,
    pub prompt: String,
    pub model: String,
    pub title: String,
    pub summary: String,
    pub hours_per_week: u32,
    pub notes: String,
    pub created_at: i64,
    pub phases: Vec<Phase>,
    /// None for courses created before usage tracking.
    pub usage: Option<Usage>,
    pub gen_secs: f32,
    /// Slash-separated folder path, e.g. "AI/LLMs/RAG"; empty = root.
    pub folder: String,
    pub tags: Vec<String>,
}

/// A learner edit. No phase → course notes; phase → phase note; phase + resource → resource done/note.
#[derive(Deserialize, Default, Debug)]
pub struct Patch {
    pub phase: Option<usize>,
    pub resource: Option<usize>,
    pub done: Option<bool>,
    pub note: Option<String>,
    /// Organizing fields (title, folder, tags) can be combined but not mixed with a phase/resource edit.
    pub title: Option<String>,
    pub folder: Option<String>,
    pub tags: Option<Vec<String>>,
}

pub const MAX_TITLE: usize = 200;
pub const MAX_FOLDER: usize = 300;
pub const MAX_TAG: usize = 40;
pub const MAX_TAGS: usize = 20;

/// Trims each path segment and drops empty ones: " a // b/ " → "a/b".
pub fn clean_folder(f: &str) -> AppResult<String> {
    let f = f.split('/').map(str::trim).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("/");
    if f.chars().count() > MAX_FOLDER {
        return Err(bad_request(format!("folder must be at most {MAX_FOLDER} characters")));
    }
    Ok(f)
}

/// "a/b/c" → ["a", "a/b", "a/b/c"]; "" → [].
pub fn ancestors(path: &str) -> Vec<String> {
    path.match_indices('/').map(|(i, _)| path[..i].to_owned()).chain((!path.is_empty()).then(|| path.to_owned())).collect()
}

/// If `path` is `from` or inside it, the same path re-rooted at `to`: ("a/b/c", "a/b", "x") → "x/c".
pub fn reparent(path: &str, from: &str, to: &str) -> Option<String> {
    let rest = path.strip_prefix(from)?;
    (rest.is_empty() || rest.starts_with('/')).then(|| format!("{to}{rest}"))
}

/// Trims, drops empties and case-insensitive duplicates, keeps first spelling and order.
fn clean_tags(tags: Vec<String>) -> AppResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = t.trim();
        if t.is_empty() || out.iter().any(|o| o.eq_ignore_ascii_case(t)) {
            continue;
        }
        if t.chars().count() > MAX_TAG {
            return Err(bad_request(format!("tags must be at most {MAX_TAG} characters")));
        }
        out.push(t.to_owned());
    }
    if out.len() > MAX_TAGS {
        return Err(bad_request(format!("at most {MAX_TAGS} tags")));
    }
    Ok(out)
}

impl Course {
    /// Parses the course JSON out of a model reply, which may wrap it in prose or ``` fences.
    pub fn from_llm_reply(reply: &str) -> anyhow::Result<Self> {
        let json = extract_json(reply).ok_or_else(|| anyhow::anyhow!("model returned no JSON"))?;
        serde_json::from_str(json).map_err(|e| anyhow::anyhow!("bad course JSON: {e}"))
    }

    pub fn apply(&mut self, p: Patch) -> AppResult<()> {
        if p.title.is_some() || p.folder.is_some() || p.tags.is_some() {
            if p.phase.is_some() || p.resource.is_some() || p.done.is_some() || p.note.is_some() {
                return Err(bad_request("title, folder and tags can't be combined with a note/done edit"));
            }
            // Validate everything before mutating so a bad field leaves the course untouched.
            let title = match p.title.as_deref().map(str::trim) {
                Some(t) if t.is_empty() || t.chars().count() > MAX_TITLE => {
                    return Err(bad_request(format!("title must be 1-{MAX_TITLE} characters")));
                }
                t => t.map(str::to_owned),
            };
            let folder = p.folder.as_deref().map(clean_folder).transpose()?;
            let tags = p.tags.map(clean_tags).transpose()?;
            if let Some(t) = title {
                self.title = t;
            }
            if let Some(f) = folder {
                self.folder = f;
            }
            if let Some(t) = tags {
                self.tags = t;
            }
            return Ok(());
        }
        if p.done.is_none() && p.note.is_none() {
            return Err(bad_request("nothing to update"));
        }
        if p.done.is_some() && p.resource.is_none() {
            return Err(bad_request("done needs phase and resource"));
        }
        let Some(i) = p.phase else {
            if p.resource.is_some() {
                return Err(bad_request("resource needs phase"));
            }
            self.notes = p.note.unwrap_or_default();
            return Ok(());
        };
        let phase = self.phases.get_mut(i).ok_or(AppError::NotFound("no such phase"))?;
        let Some(j) = p.resource else {
            phase.note = p.note.unwrap_or_default();
            return Ok(());
        };
        let r = phase.resources.get_mut(j).ok_or(AppError::NotFound("no such resource"))?;
        if let Some(done) = p.done {
            r.done = done;
        }
        if let Some(note) = p.note {
            r.note = note;
        }
        Ok(())
    }

    /// Context for the tutor: the course, the focused phase/resource and the learner's own notes.
    pub fn tutor_prompt(&self, phase: Option<usize>, resource: Option<usize>, question: &str) -> String {
        let mut ctx = format!("Course: {}\n{}\nLearner's course notes:\n{}\n", self.title, self.summary, self.notes);
        if let Some(p) = phase.and_then(|i| self.phases.get(i)) {
            ctx += &format!("\nCurrent phase: {} — goal: {}\nPhase notes:\n{}\n", p.title, p.goal, p.note);
            if let Some(r) = resource.and_then(|j| p.resources.get(j)) {
                ctx += &format!("\nCurrent resource: {} ({}) {}\nLearner's notes on it:\n{}\n", r.title, r.kind, r.url, r.note);
            }
        }
        format!("{ctx}\nQuestion: {question}")
    }
}

fn extract_json(s: &str) -> Option<&str> {
    let (a, b) = (s.find('{')?, s.rfind('}')?);
    (a < b).then(|| &s[a..=b])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn course() -> Course {
        Course::from_llm_reply(r#"```json
{"title":"t","phases":[{"title":"p","resources":[{"title":"r","url":"u"}]}]}
```"#)
        .unwrap()
    }

    fn patch(phase: Option<usize>, resource: Option<usize>, done: Option<bool>, note: Option<&str>) -> Patch {
        Patch { phase, resource, done, note: note.map(Into::into), ..Patch::default() }
    }

    #[test]
    fn parses_fenced_reply_with_defaults() {
        let c = course();
        assert_eq!(c.phases[0].resources[0].title, "r");
        assert!(!c.phases[0].resources[0].done);
        assert!(Course::from_llm_reply("no json").is_err());
        assert!(Course::from_llm_reply("} {").is_err());
    }

    #[test]
    fn patch_targets_each_level() {
        let mut c = course();
        c.apply(patch(None, None, None, Some("cn"))).unwrap();
        c.apply(patch(Some(0), None, None, Some("pn"))).unwrap();
        c.apply(patch(Some(0), Some(0), Some(true), Some("rn"))).unwrap();
        assert_eq!((c.notes.as_str(), c.phases[0].note.as_str()), ("cn", "pn"));
        let r = &c.phases[0].resources[0];
        assert_eq!((r.done, r.note.as_str()), (true, "rn"));
    }

    #[test]
    fn patch_rejects_invalid_shapes() {
        let mut c = course();
        let before = c.clone();
        for p in [
            patch(None, None, None, None),
            patch(Some(0), None, Some(true), None),
            patch(None, Some(0), None, Some("x")),
        ] {
            assert!(matches!(c.apply(p), Err(AppError::BadRequest(_))));
        }
        assert!(matches!(c.apply(patch(Some(9), None, None, Some("x"))), Err(AppError::NotFound(_))));
        assert!(matches!(c.apply(patch(Some(0), Some(9), Some(true), None)), Err(AppError::NotFound(_))));
        assert_eq!(c, before);
    }

    #[test]
    fn patch_renames_course() {
        let mut c = course();
        let title = |t: &str| Patch { title: Some(t.into()), ..Patch::default() };
        c.apply(title("  New name  ")).unwrap();
        assert_eq!(c.title, "New name");
        for bad in ["   ", &"x".repeat(MAX_TITLE + 1)] {
            assert!(matches!(c.apply(title(bad)), Err(AppError::BadRequest(_))));
        }
        let mixed = Patch { title: Some("t".into()), phase: Some(0), ..Patch::default() };
        assert!(matches!(c.apply(mixed), Err(AppError::BadRequest(_))), "title can't be combined with a target");
        assert_eq!(c.title, "New name");
    }

    #[test]
    fn patch_sets_folder_and_tags() {
        let mut c = course();
        let p = Patch { folder: Some(" AI // LLMs/ ".into()), tags: Some(vec![" rust ".into(), "Rust".into(), "".into(), "ml".into()]), ..Patch::default() };
        c.apply(p).unwrap();
        assert_eq!((c.folder.as_str(), c.tags.clone()), ("AI/LLMs", vec!["rust".to_string(), "ml".into()]));
        let before = c.clone();
        let bad = Patch { title: Some("ok".into()), tags: Some(vec!["x".repeat(MAX_TAG + 1)]), ..Patch::default() };
        assert!(matches!(c.apply(bad), Err(AppError::BadRequest(_))));
        let too_many = Patch { tags: Some((0..=MAX_TAGS).map(|i| i.to_string()).collect()), ..Patch::default() };
        assert!(matches!(c.apply(too_many), Err(AppError::BadRequest(_))));
        let mixed = Patch { folder: Some("x".into()), note: Some("n".into()), ..Patch::default() };
        assert!(matches!(c.apply(mixed), Err(AppError::BadRequest(_))));
        assert_eq!(c, before, "rejected patches change nothing");
        c.apply(Patch { folder: Some("/".into()), ..Patch::default() }).unwrap();
        assert_eq!(c.folder, "", "slash-only path moves to root");
    }

    #[test]
    fn ancestors_lists_every_level() {
        assert_eq!(ancestors("a/b/c"), ["a", "a/b", "a/b/c"]);
        assert!(ancestors("").is_empty());
    }

    #[test]
    fn reparent_only_matches_whole_segments() {
        assert_eq!(reparent("a/b/c", "a/b", "x").as_deref(), Some("x/c"));
        assert_eq!(reparent("a/b", "a/b", "x").as_deref(), Some("x"));
        assert_eq!(reparent("a/bc", "a/b", "x"), None, "sibling with shared prefix untouched");
        assert_eq!(reparent("z", "a", "x"), None);
    }

    #[test]
    fn tutor_prompt_includes_focus_and_notes() {
        let mut c = course();
        c.phases[0].resources[0].note = "my resource note".into();
        let p = c.tutor_prompt(Some(0), Some(0), "why?");
        assert!(p.contains("Current phase: p") && p.contains("my resource note") && p.ends_with("Question: why?"));
        assert!(!c.tutor_prompt(Some(5), None, "q").contains("Current phase"));
    }
}
