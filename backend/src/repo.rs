//! Course persistence port and its MongoDB adapter.
use crate::domain::Course;
use async_trait::async_trait;
use futures::TryStreamExt;
use mongodb::{Collection, bson::doc};

#[async_trait]
pub trait CourseRepo: Send + Sync {
    /// Newest first.
    async fn list(&self) -> anyhow::Result<Vec<Course>>;
    async fn get(&self, id: &str) -> anyhow::Result<Option<Course>>;
    /// Insert or replace by id.
    async fn save(&self, course: &Course) -> anyhow::Result<()>;
    async fn delete(&self, id: &str) -> anyhow::Result<()>;
}

pub struct MongoCourseRepo(Collection<Course>);

impl MongoCourseRepo {
    pub fn new(collection: Collection<Course>) -> Self {
        Self(collection)
    }
}

#[async_trait]
impl CourseRepo for MongoCourseRepo {
    async fn list(&self) -> anyhow::Result<Vec<Course>> {
        Ok(self.0.find(doc! {}).sort(doc! {"created_at": -1}).await?.try_collect().await?)
    }

    async fn get(&self, id: &str) -> anyhow::Result<Option<Course>> {
        Ok(self.0.find_one(doc! {"_id": id}).await?)
    }

    async fn save(&self, course: &Course) -> anyhow::Result<()> {
        self.0.replace_one(doc! {"_id": &course.id}, course).upsert(true).await?;
        Ok(())
    }

    async fn delete(&self, id: &str) -> anyhow::Result<()> {
        self.0.delete_one(doc! {"_id": id}).await?;
        Ok(())
    }
}

/// In-process repo for tests.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryRepo(pub std::sync::Mutex<Vec<Course>>);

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
}
