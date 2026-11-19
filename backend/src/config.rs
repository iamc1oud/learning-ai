use std::net::SocketAddr;

/// Runtime settings, read once from the environment at startup.
pub struct Config {
    pub mongo_uri: String,
    pub mongo_db: String,
    pub bind: SocketAddr,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let var = |k: &str, default: &str| std::env::var(k).unwrap_or_else(|_| default.to_owned());
        Ok(Self {
            mongo_uri: var("MONGODB_URI", "mongodb://localhost:27017"),
            mongo_db: var("MONGODB_DB", "learning"),
            bind: var("BIND_ADDR", "127.0.0.1:3001").parse()?,
        })
    }
}
