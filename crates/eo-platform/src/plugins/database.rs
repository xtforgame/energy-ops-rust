//! 連線池與 migration：開機時先連一次、套用所有 migration（編進 binary）。

use crate::azldi::Plugin;
use crate::core::CoreRef;
use crate::plugin::{AppPlugin, StartContext, StartError};
use async_trait::async_trait;
use sqlx::migrate::Migrator;

// Only independently verified byte variants of the same SQL may be accepted.
fn known_migration_variant(version: i64, embedded: &[u8], stored: &[u8]) -> bool {
    let variants: &[&str] = match version {
        109 => &[
            "87fdbdc57b353d1ce0818f748ea4b669eaa7329435ce0b24ec8e8228f413b763a18bb3a8b35069fdc37dbcc7130a5dbd",
            "4da5d73386c6bff1bfb2bd960708c91bec402c57266282621c750a24e189c7b5edf434cb908f0ee846d4a40428d7cd6b",
            "127f92184fc880e78c19978cdcf8bcac9a21e00d793472fe8d84aedb05bd1c0fdd3c74c9c1b8d6655435d57c88c53b64",
        ],
        111 => &[
            "5df2a10d07fdd4bab332d7d6848f1e7ebc0c4f044e01272f70a2b0fa892f06f0b90515eabda7776a37ed1999aca9b962",
            "0578661d9ec6033a50a0a917b66ffa067e2b2c37a6a82cf0d353300bad8c3202a3b5954339e4d969f6153017cc91d08a",
        ],
        _ => return false,
    };
    variants.contains(&hex::encode(embedded).as_str()) && variants.contains(&hex::encode(stored).as_str())
}

/// Preserve migration history. Only adjust the in-memory expected checksum for
/// previously shipped, byte-verified line-ending variants. Unknown edits still
/// fail SQLx validation; migrations are never skipped or marked applied here.
async fn compatible_migrator(migrator: &Migrator, pool: &sqlx::PgPool) -> Result<Migrator, sqlx::Error> {
    let mut migrations = migrator.migrations.to_vec();
    let exists: bool = sqlx::query_scalar("SELECT to_regclass('_sqlx_migrations') IS NOT NULL")
        .fetch_one(pool).await?;
    if exists {
        let applied: Vec<(i64, Vec<u8>)> = sqlx::query_as(
            "SELECT version, checksum FROM _sqlx_migrations WHERE success = true AND version IN (109,111)"
        ).fetch_all(pool).await?;
        for (version, checksum) in applied {
            if let Some(migration) = migrations.iter_mut().find(|m| m.version == version) {
                if migration.checksum.as_ref() != checksum.as_slice()
                    && known_migration_variant(version, &migration.checksum, &checksum) {
                    log::warn!("[database] accepting verified line-ending variant for migration {version}; stored history unchanged");
                    migration.checksum = std::borrow::Cow::Owned(checksum);
                }
            }
        }
    }
    Ok(Migrator { migrations: std::borrow::Cow::Owned(migrations),
        ignore_missing: migrator.ignore_missing, locking: migrator.locking, no_tx: migrator.no_tx })
}

#[cfg(test)]
mod migration_compat_tests {
    use super::*;
    fn bytes(s: &str) -> Vec<u8> { hex::decode(s).unwrap() }
    const OLD: &str = "87fdbdc57b353d1ce0818f748ea4b669eaa7329435ce0b24ec8e8228f413b763a18bb3a8b35069fdc37dbcc7130a5dbd";
    const NEW: &str = "127f92184fc880e78c19978cdcf8bcac9a21e00d793472fe8d84aedb05bd1c0fdd3c74c9c1b8d6655435d57c88c53b64";
    #[test]
    fn accepts_verified_historical_line_endings() {
        assert!(known_migration_variant(109, &bytes(NEW), &bytes(OLD)));
    }
    #[test]
    fn rejects_unknown_sql_and_other_versions() {
        assert!(!known_migration_variant(109, &[0;48], &bytes(OLD)));
        assert!(!known_migration_variant(109, &bytes(NEW), &[0;48]));
        assert!(!known_migration_variant(110, &bytes(NEW), &bytes(OLD)));
    }
}

pub struct DatabasePlugin {
    core: CoreRef,
    migrator: &'static Migrator,
}

impl DatabasePlugin {
    pub fn new(core: CoreRef, migrator: &'static Migrator) -> Self {
        Self { core, migrator }
    }
}

impl Plugin for DatabasePlugin {
    fn name(&self) -> &str {
        "database"
    }
    crate::plugin_boilerplate!();
}

#[async_trait]
impl AppPlugin for DatabasePlugin {
    async fn on_start(&self, _ctx: &StartContext) -> Result<(), StartError> {
        compatible_migrator(self.migrator, &self.core.pool).await
            .map_err(|e| StartError::new(format!("migration compatibility check failed: {e}")))?
            .run(&self.core.pool)
            .await
            .map_err(|e| StartError::new(format!("migration failed: {e}")))?;
        log::info!("[database] migrations applied ({} total)", self.migrator.iter().count());
        Ok(())
    }

    async fn on_destroy(&self) {
        self.core.pool.close().await;
    }
}
