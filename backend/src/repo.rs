//! Course persistence port and its MongoDB adapter.
use crate::domain::Course;
use async_trait::async_trait;
use futures::TryStreamExt;
use mongodb::{
    Collection, Database,
    bson::{Document, doc},
};

#[async_trait]
pub trait CourseRepo: Send + Sync {
    /// Newest first.
    async fn list(&self) -> anyhow::Result<Vec<Course>>;
    async fn get(&self, id: &str) -> anyhow::Result<Option<Course>>;
    /// Insert or replace by id.
    async fn save(&self, course: &Course) -> anyhow::Result<()>;
    async fn delete(&self, id: &str) -> anyhow::Result<()>;
    /// Explicitly saved folder paths (they persist even when empty).
    async fn folders(&self) -> anyhow::Result<Vec<String>>;
    /// Idempotent: already-saved paths are left alone.
    async fn add_folders(&self, paths: &[String]) -> anyhow::Result<()>;
    async fn remove_folders(&self, paths: &[String]) -> anyhow::Result<()>;
}

pub struct MongoCourseRepo {
    courses: Collection<Course>,
    /// One `{_id: "a/b"}` document per folder path.
    folders: Collection<Document>,
}

impl MongoCourseRepo {
    pub fn new(db: &Database) -> Self {
        Self { courses: db.collection("courses"), folders: db.collection("folders") }
    }
}

#[async_trait]
impl CourseRepo for MongoCourseRepo {
    async fn list(&self) -> anyhow::Result<Vec<Course>> {
        Ok(self
            .courses
            .find(doc! {})
            .sort(doc! {"created_at": -1})
            .await?
            .try_collect()
            .await?)
    }

    async fn get(&self, id: &str) -> anyhow::Result<Option<Course>> {
        Ok(self.courses.find_one(doc! {"_id": id}).await?)
    }

    async fn save(&self, course: &Course) -> anyhow::Result<()> {
        self.courses
            .replace_one(doc! {"_id": &course.id}, course)
            .upsert(true)
            .await?;
        Ok(())
    }

    async fn delete(&self, id: &str) -> anyhow::Result<()> {
        self.courses.delete_one(doc! {"_id": id}).await?;
        Ok(())
    }

    async fn folders(&self) -> anyhow::Result<Vec<String>> {
        let docs: Vec<Document> = self.folders.find(doc! {}).await?.try_collect().await?;
        Ok(docs.iter().filter_map(|d| d.get_str("_id").ok().map(str::to_owned)).collect())
    }

    async fn add_folders(&self, paths: &[String]) -> anyhow::Result<()> {
        for p in paths {
            self.folders.replace_one(doc! {"_id": p}, doc! {"_id": p}).upsert(true).await?;
        }
        Ok(())
    }

    async fn remove_folders(&self, paths: &[String]) -> anyhow::Result<()> {
        self.folders.delete_many(doc! {"_id": {"$in": paths}}).await?;
        Ok(())
    }
}

/// In-process repo for tests.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryRepo(pub std::sync::Mutex<Vec<Course>>, pub std::sync::Mutex<Vec<String>>);

#[cfg(test)]
#[async_trait]
impl CourseRepo for MemoryRepo {
    async fn list(&self) -> anyhow::Result<Vec<Course>> {
        let mut v = self.0.lock().unwrap().clone();
        v.sort_by_key(|c| std::cmp::Reverse(c.created_at));
        Ok(v)
    }
    async fn get(&self, id: &str) -> anyhow::Result<Option<Course>> {
        Ok(self.0.lock().unwrap().iter().find(|c| c.id == id).cloned())
    }
    async fn save(&self, course: &Course) -> anyhow::Result<()> {
        let mut v = self.0.lock().unwrap();
        v.retain(|c| c.id != course.id);
        v.push(course.clone());
        Ok(())
    }
    async fn delete(&self, id: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().retain(|c| c.id != id);
        Ok(())
    }
    async fn folders(&self) -> anyhow::Result<Vec<String>> {
        Ok(self.1.lock().unwrap().clone())
    }
    async fn add_folders(&self, paths: &[String]) -> anyhow::Result<()> {
        let mut v = self.1.lock().unwrap();
        for p in paths {
            if !v.contains(p) {
                v.push(p.clone());
            }
        }
        Ok(())
    }
    async fn remove_folders(&self, paths: &[String]) -> anyhow::Result<()> {
        self.1.lock().unwrap().retain(|p| !paths.contains(p));
        Ok(())
    }
}
