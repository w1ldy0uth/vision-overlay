//! User goals are not captured game facts and survive every account snapshot.
use crate::Store;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sqlx::{Connection, Row};

impl Store {
    pub async fn planner_presets(&mut self, profile: &str) -> Result<Value> {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM profiles WHERE profile_id=?)")
                .bind(profile)
                .fetch_one(&mut self.connection)
                .await?;
        ensure!(exists, "Profile not found");
        let rows: Vec<(String, String)> = sqlx::query_as("SELECT preset_id,name FROM planner_presets WHERE profile_id=? ORDER BY name COLLATE NOCASE,preset_id")
            .bind(profile).fetch_all(&mut self.connection).await?;
        let mut presets: Vec<_> = rows
            .into_iter()
            .map(|(id, name)| json!({"id":id,"name":name}))
            .collect();
        if !presets.iter().any(|p| p["id"] == "default") {
            presets.insert(0, json!({"id":"default","name":"Основной"}));
        }
        Ok(json!({"presets":presets}))
    }

    pub async fn save_planner_preset(&mut self, profile: &str, request: Value) -> Result<Value> {
        let name = request["name"]
            .as_str()
            .context("Missing preset name")?
            .trim();
        ensure!(
            !name.is_empty() && name.chars().count() <= 64 && !name.chars().any(char::is_control),
            "Invalid preset name"
        );
        let mut tx = self.connection.begin().await?;
        let id = if let Some(id) = request["id"].as_str() {
            if id != "default" {
                let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM planner_presets WHERE profile_id=? AND preset_id=?)")
                    .bind(profile).bind(id).fetch_one(&mut *tx).await?;
                ensure!(exists, "Preset not found");
            }
            id.to_owned()
        } else {
            let count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM planner_presets WHERE profile_id=? AND preset_id!='default'",
            )
            .bind(profile)
            .fetch_one(&mut *tx)
            .await?;
            ensure!(count < 31, "Preset limit reached");
            uuid::Uuid::new_v4().to_string()
        };
        ensure!(id == "default" || name.to_lowercase() != "основной" || sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM planner_presets WHERE profile_id=? AND preset_id='default')")
            .bind(profile).fetch_one(&mut *tx).await?, "Preset already exists");
        let names: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM planner_presets WHERE profile_id=? AND preset_id!=?",
        )
        .bind(profile)
        .bind(&id)
        .fetch_all(&mut *tx)
        .await?;
        ensure!(
            !names
                .iter()
                .any(|other| other.to_lowercase() == name.to_lowercase()),
            "Preset already exists"
        );
        sqlx::query("INSERT INTO planner_presets(profile_id,preset_id,name) VALUES(?,?,?) ON CONFLICT(profile_id,preset_id) DO UPDATE SET name=excluded.name")
            .bind(profile).bind(&id).bind(name).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(json!({"id":id,"name":name}))
    }

    async fn planner_change(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        profile: &str,
        revision: i64,
        payload: Value,
    ) -> Result<()> {
        let capture = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO captures VALUES(?,?,?,?,?,1,'system',strftime('%Y-%m-%dT%H:%M:%fZ','now'))").bind(&capture).bind(format!("planner:{capture}")).bind("{}").bind("{\"mode\":\"system\"}").bind("planner-v1").execute(&mut **tx).await?;
        sqlx::query("INSERT INTO epochs VALUES(?,'0',?,'user_goal')")
            .bind(&capture)
            .bind(profile)
            .execute(&mut **tx)
            .await?;
        sqlx::query("INSERT INTO events VALUES(?,1,'0',?,'planner.changed',?,?,'applied',?)")
            .bind(&capture)
            .bind(profile)
            .bind(crate::ingest::now_ms())
            .bind(json!({"kind":"planner.changed","payload":payload}).to_string())
            .bind(revision)
            .execute(&mut **tx)
            .await?;
        sqlx::query("INSERT INTO change_log VALUES(?,?,1,?,?)")
            .bind(revision)
            .bind(&capture)
            .bind(profile)
            .bind("[\"planner\"]")
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    pub async fn delete_planner_preset(
        &mut self,
        profile: &str,
        id: &str,
        expected_name: &str,
    ) -> Result<Value> {
        let mut tx = self.connection.begin().await?;
        let name: Option<String> = sqlx::query_scalar("SELECT COALESCE(p.name,'Основной') FROM profiles a LEFT JOIN planner_presets p ON p.profile_id=a.profile_id AND p.preset_id=? WHERE a.profile_id=? AND (p.preset_id IS NOT NULL OR ?='default')")
            .bind(id).bind(profile).bind(id).fetch_optional(&mut *tx).await?;
        ensure!(
            name.as_deref() == Some(expected_name),
            "Preset changed or missing"
        );
        // Unmapped goals belong to the implicit default. Delete goals before their links.
        let deleted=sqlx::query("DELETE FROM planner_goals WHERE profile_id=? AND goal_id IN (
            SELECT g.goal_id FROM planner_goals g LEFT JOIN planner_preset_goals m USING(profile_id,goal_id)
            WHERE g.profile_id=? AND COALESCE(m.preset_id,'default')=?)")
            .bind(profile).bind(profile).bind(id).execute(&mut *tx).await?.rows_affected();
        sqlx::query("DELETE FROM planner_presets WHERE profile_id=? AND preset_id=?")
            .bind(profile)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        // Keep the default slot stable for old clients and backups. Only the chosen
        // successor loses its mapping. Its goal IDs, values and revisions survive.
        let mut promoted = None;
        if id == "default" {
            let next:Option<String>=sqlx::query_scalar("SELECT preset_id FROM planner_presets WHERE profile_id=? ORDER BY name COLLATE NOCASE,preset_id LIMIT 1")
                .bind(profile).fetch_optional(&mut *tx).await?;
            if let Some(next) = next {
                sqlx::query("DELETE FROM planner_preset_goals WHERE profile_id=? AND preset_id=?")
                    .bind(profile)
                    .bind(&next)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("UPDATE planner_presets SET preset_id='default' WHERE profile_id=? AND preset_id=?")
                    .bind(profile).bind(&next).execute(&mut *tx).await?;
                promoted = Some(next);
            }
        }
        let revision: i64 = sqlx::query_scalar(
            "UPDATE store_meta SET revision=revision+1 WHERE singleton=1 RETURNING revision",
        )
        .fetch_one(&mut *tx)
        .await?;
        Self::planner_change(
            &mut tx,
            profile,
            revision,
            json!({"preset_id":id,"deleted":true,"goals_deleted":deleted,"promoted":promoted}),
        )
        .await?;
        tx.commit().await?;
        Ok(json!({"deleted":id,"promoted":promoted,"goals_deleted":deleted}))
    }

    pub async fn planner_goals(&mut self, profile: &str, preset: &str) -> Result<Value> {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM profiles WHERE profile_id=? AND (?='default' OR EXISTS(SELECT 1 FROM planner_presets WHERE profile_id=profiles.profile_id AND preset_id=?)))")
            .bind(profile).bind(preset).bind(preset).fetch_one(&mut self.connection).await?;
        ensure!(exists, "Profile or preset not found");
        let rows = sqlx::query("SELECT g.* FROM planner_goals g LEFT JOIN planner_preset_goals m USING(profile_id,goal_id) WHERE g.profile_id=? AND COALESCE(m.preset_id,'default')=? ORDER BY g.goal_id")
            .bind(profile).bind(preset).fetch_all(&mut self.connection).await?;
        let goals=rows.into_iter().map(|r|Ok(json!({"goal_id":r.get::<String,_>("goal_id"),"revision":r.get::<i64,_>("revision").to_string(),"values":serde_json::from_str::<Value>(r.get("goal_json"))?}))).collect::<Result<Vec<_>>>()?;
        Ok(json!({"goals":goals}))
    }
    pub async fn save_planner_goal(&mut self, profile: &str, request: Value) -> Result<Value> {
        let obj = request.as_object().context("Missing request")?;
        ensure!(
            obj.keys().all(|k| matches!(
                k.as_str(),
                "goal_id" | "revision" | "values" | "delete" | "preset_id"
            )),
            "Unknown goal field"
        );
        let id = match request["goal_id"].as_str() {
            Some(s) => {
                uuid::Uuid::parse_str(s)?;
                s.to_owned()
            }
            None => uuid::Uuid::new_v4().to_string(),
        };
        let expected = request["revision"]
            .as_str()
            .map(crate::reader::decimal)
            .transpose()?;
        let preset = request["preset_id"].as_str().unwrap_or("default");
        let delete = request["delete"] == true;
        let v = &request["values"];
        let mut tx = self.connection.begin().await?;
        let profile_count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM profiles WHERE profile_id=?")
                .bind(profile)
                .fetch_one(&mut *tx)
                .await?;
        ensure!(profile_count == 1, "Profile not found");
        if preset != "default" {
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM planner_presets WHERE profile_id=? AND preset_id=?)",
            )
            .bind(profile)
            .bind(preset)
            .fetch_one(&mut *tx)
            .await?;
            ensure!(exists, "Preset not found");
        }
        let current: Option<i64> = sqlx::query_scalar(
            "SELECT g.revision FROM planner_goals g LEFT JOIN planner_preset_goals m USING(profile_id,goal_id) WHERE g.profile_id=? AND g.goal_id=? AND COALESCE(m.preset_id,'default')=?",
        )
        .bind(profile)
        .bind(&id)
        .bind(preset)
        .fetch_optional(&mut *tx)
        .await?;
        ensure!(current == expected, "Goal changed; reload before editing");
        if delete {
            ensure!(current.is_some(), "Goal not found");
        } else {
            let fields = v.as_object().context("Missing goal")?;
            ensure!(
                fields.keys().all(|k| matches!(
                    k.as_str(),
                    "collection"
                        | "entity_key"
                        | "level"
                        | "ascension"
                        | "skill_depot_id"
                        | "talents"
                        | "priority"
                        | "equipped_weapon"
                )),
                "Unknown goal property"
            );
            let collection = v["collection"].as_str().context("Missing collection")?;
            ensure!(
                matches!(collection, "characters" | "weapons"),
                "Invalid goal collection"
            );
            let key = v["entity_key"].as_str().context("Missing entity")?;
            let reference_id = key.strip_prefix(if collection == "characters" {
                "catalog-avatar:"
            } else {
                "catalog-weapon:"
            });
            crate::legacy::decimal(reference_id.unwrap_or(key))?;
            ensure!(
                v["level"].as_u64().is_some_and(|n| (1..=100).contains(&n))
                    && v["ascension"].as_u64().is_some_and(|n| n <= 6)
                    && v["priority"].as_u64().is_some_and(|n| n <= 999),
                "Invalid goal target"
            );
            if let Some(weapon) = v.get("equipped_weapon") {
                let target = weapon
                    .as_object()
                    .context("Invalid equipped weapon target")?;
                ensure!(
                    collection == "characters"
                        && target.len() == 2
                        && weapon["level"]
                            .as_u64()
                            .is_some_and(|n| (1..=90).contains(&n))
                        && weapon["ascension"].as_u64().is_some_and(|n| {
                            let level = weapon["level"].as_u64().unwrap_or_default();
                            let caps = [20, 40, 50, 60, 70, 80];
                            let minimum = caps.iter().filter(|&&cap| cap < level).count() as u64;
                            n == minimum || (n == minimum + 1 && caps.contains(&level))
                        }),
                    "Invalid equipped weapon target"
                );
            }
            let duplicate:i64=sqlx::query_scalar("SELECT count(*) FROM planner_goals g LEFT JOIN planner_preset_goals m USING(profile_id,goal_id) WHERE g.profile_id=? AND COALESCE(m.preset_id,'default')=? AND g.goal_id!=? AND json_extract(goal_json,'$.collection')=? AND json_extract(goal_json,'$.entity_key')=?").bind(profile).bind(preset).bind(&id).bind(collection).bind(key).fetch_one(&mut *tx).await?;
            ensure!(
                duplicate == 0,
                "An entity already has a goal; edit it instead"
            );
            let entity = if reference_id.is_none() {
                let entity:String=sqlx::query_scalar("SELECT value_json FROM current_entities WHERE profile_id=? AND collection=? AND entity_key=?").bind(profile).bind(collection).bind(key).fetch_optional(&mut *tx).await?.context("Target entity not found")?;
                Some(serde_json::from_str::<Value>(&entity)?)
            } else {
                None
            };
            let talents = v["talents"].as_object().context("Missing talents")?;
            ensure!(talents.len() <= 6, "Too many talents");
            ensure!(
                talents
                    .iter()
                    .all(|(id, n)| crate::legacy::decimal(id).is_ok()
                        && n.as_u64().is_some_and(|n| (1..=10).contains(&n))),
                "Invalid base talent target"
            );
            if collection == "weapons" {
                ensure!(
                    talents.is_empty() && v["skill_depot_id"].is_null(),
                    "Weapon has talents"
                );
            } else if let Some(entity) = entity {
                let depot = v["skill_depot_id"]
                    .as_u64()
                    .context("Missing skill depot")?;
                let saved:Option<String>=sqlx::query_scalar("SELECT value_json FROM current_entities WHERE profile_id=? AND collection='traveler_depots' AND entity_key=?").bind(profile).bind(depot.to_string()).fetch_optional(&mut *tx).await?;
                let active = entity["skill_depot_id"].as_u64() == Some(depot);
                let skills = if active {
                    entity["skill_levels"].clone()
                } else {
                    let saved: Value =
                        serde_json::from_str(&saved.context("Unknown skill depot")?)?;
                    ensure!(saved["guid"] == key, "Traveler identity mismatch");
                    saved["skill_levels"].clone()
                };
                ensure!(
                    talents.keys().all(|id| skills.get(id).is_some()),
                    "Invalid base talent target"
                );
            } else {
                ensure!(
                    v["skill_depot_id"].as_u64().is_some_and(|id| id > 0),
                    "Missing skill depot"
                );
            }
            if current.is_none() {
                let count: i64 =
                    sqlx::query_scalar("SELECT count(*) FROM planner_goals g LEFT JOIN planner_preset_goals m USING(profile_id,goal_id) WHERE g.profile_id=? AND COALESCE(m.preset_id,'default')=?")
                        .bind(profile).bind(preset)
                        .fetch_one(&mut *tx)
                        .await?;
                ensure!(count < 256, "Goal limit reached");
            }
        }
        sqlx::query("UPDATE store_meta SET revision=revision+1 WHERE singleton=1")
            .execute(&mut *tx)
            .await?;
        let revision: i64 = sqlx::query_scalar("SELECT revision FROM store_meta")
            .fetch_one(&mut *tx)
            .await?;
        if delete {
            sqlx::query("DELETE FROM planner_goals WHERE profile_id=? AND goal_id=?")
                .bind(profile)
                .bind(&id)
                .execute(&mut *tx)
                .await?;
        } else {
            let saved = sqlx::query("INSERT INTO planner_goals VALUES(?,?,?,?) ON CONFLICT(profile_id,goal_id) DO UPDATE SET goal_json=excluded.goal_json,revision=excluded.revision WHERE planner_goals.revision=?").bind(profile).bind(&id).bind(v.to_string()).bind(revision).bind(expected).execute(&mut *tx).await?;
            ensure!(saved.rows_affected() == 1, "Goal belongs to another preset");
            if current.is_none() && preset != "default" {
                sqlx::query(
                    "INSERT INTO planner_preset_goals(profile_id,goal_id,preset_id) VALUES(?,?,?)",
                )
                .bind(profile)
                .bind(&id)
                .bind(preset)
                .execute(&mut *tx)
                .await?;
            }
        }
        Self::planner_change(
            &mut tx,
            profile,
            revision,
            json!({"goal_id":id,"deleted":delete}),
        )
        .await?;
        tx.commit().await?;
        Ok(json!({"goal_id":id,"revision":revision.to_string(),"deleted":delete}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn goals_are_profile_scoped_versioned_and_survive_portable_restore() {
        let temp = tempfile::tempdir().unwrap();
        let mut s = Store::open(&temp.path().join("test.db")).await.unwrap();
        let raw = [
            json!({"schema_version":1,"session":"0","sequence":1,"event":"source_config","data":{"mode":"live"}}),
            json!({"schema_version":1,"session":"1","sequence":2,"observed_unix_ms":"1000","event":"inventory_snapshot","data":{"completeness":"full","materials":[],"items":[{"guid":"42","item_id":11516,"kind":"weapon","level":1,"exp":0,"ascension":0}]}}),
            json!({"schema_version":1,"session":"1","sequence":3,"observed_unix_ms":"1001","event":"status","data":{"state":"stopped_game_exited"}}),
        ];
        let bytes = raw.iter().map(|v| format!("{v}\n")).collect::<String>();
        s.import(
            bytes.as_bytes(),
            &crate::legacy::Bindings::from([(
                "1".into(),
                crate::legacy::Identity {
                    uid: "700000001".into(),
                    server_region: "os_euro".into(),
                },
            )]),
        )
        .await
        .unwrap();
        let id = s.profiles().await.unwrap()[0]["profile_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let v = json!({"collection":"weapons","entity_key":"42","level":20,"ascension":0,"skill_depot_id":null,"talents":{},"priority":0});
        let result = s.save_planner_goal(&id, json!({"values":v})).await.unwrap();
        assert!(s.save_planner_goal(&id, json!({"values":v})).await.is_err());
        let goal = result["goal_id"].as_str().unwrap();
        let rev = result["revision"].as_str().unwrap();
        assert!(
            s.save_planner_goal(&id, json!({"goal_id":goal,"values":v}))
                .await
                .is_err()
        );
        assert!(
            s.save_planner_goal(
                "other",
                json!({"goal_id":goal,"revision":rev,"delete":true})
            )
            .await
            .is_err()
        );
        s.save_planner_preset(&id, json!({"id":"default","name":"Максимум"}))
            .await
            .unwrap();
        let alternate = s
            .save_planner_preset(&id, json!({"name":"До 70"}))
            .await
            .unwrap();
        let alternate_id = alternate["id"].as_str().unwrap();
        assert_eq!(
            s.planner_goals(&id, alternate_id).await.unwrap()["goals"],
            json!([])
        );
        let mut alternate_values = v.clone();
        alternate_values["level"] = json!(70);
        let alternate_goal = s
            .save_planner_goal(
                &id,
                json!({"preset_id":alternate_id,"values":alternate_values}),
            )
            .await
            .unwrap();
        assert_eq!(
            s.planner_goals(&id, "default").await.unwrap()["goals"][0]["values"]["level"],
            20
        );
        assert_eq!(
            s.planner_goals(&id, alternate_id).await.unwrap()["goals"][0]["values"]["level"],
            70
        );
        assert!(
            s.save_planner_goal(
                &id,
                json!({"goal_id":goal,"revision":rev,"preset_id":alternate_id,"delete":true})
            )
            .await
            .is_err()
        );
        assert!(
            s.save_planner_goal(
                &id,
                json!({"goal_id":goal,"preset_id":alternate_id,"values":v})
            )
            .await
            .is_err()
        );
        let future = s
            .save_planner_preset(&id, json!({"name":"Future"}))
            .await
            .unwrap();
        let future_id = future["id"].as_str().unwrap();
        let future_goals = [
            json!({"collection":"characters","entity_key":"catalog-avatar:10000137","level":70,"ascension":5,"skill_depot_id":13701,"talents":{"30601":6},"priority":0}),
            json!({"collection":"weapons","entity_key":"catalog-weapon:11501","level":90,"ascension":6,"skill_depot_id":null,"talents":{},"priority":1}),
        ];
        for values in future_goals {
            let request = json!({"preset_id":future_id,"values":values});
            s.save_planner_goal(&id, request.clone()).await.unwrap();
            assert!(s.save_planner_goal(&id, request).await.is_err());
        }
        let path = temp.path().join("planner.visionbackup");
        s.backup(
            &path,
            crate::backup::Settings::default(),
            json!({"schema_version":1}),
        )
        .await
        .unwrap();
        let validated = crate::backup::validate(&path).await.unwrap();
        let mut restored = Store::open(&temp.path().join("restored.db")).await.unwrap();
        restored
            .restore(&validated, &temp.path().join("rollback.visionbackup"), &[])
            .await
            .unwrap();
        assert_eq!(
            s.planner_goals(&id, "default").await.unwrap(),
            restored.planner_goals(&id, "default").await.unwrap()
        );
        assert_eq!(
            s.planner_presets(&id).await.unwrap(),
            restored.planner_presets(&id).await.unwrap()
        );
        assert_eq!(
            s.planner_goals(&id, alternate_id).await.unwrap(),
            restored.planner_goals(&id, alternate_id).await.unwrap()
        );
        assert_eq!(
            s.planner_goals(&id, future_id).await.unwrap(),
            restored.planner_goals(&id, future_id).await.unwrap()
        );
        let original = restored.planner_goals(&id, "default").await.unwrap();
        let other = restored.planner_goals(&id, future_id).await.unwrap();
        let name = alternate["name"].as_str().unwrap();
        assert!(
            restored
                .delete_planner_preset("other", alternate_id, name)
                .await
                .is_err()
        );
        assert!(
            restored
                .delete_planner_preset(&id, alternate_id, "stale")
                .await
                .is_err()
        );
        let result = restored
            .delete_planner_preset(&id, alternate_id, name)
            .await
            .unwrap();
        assert_eq!(result["goals_deleted"], 1);
        assert!(restored.planner_goals(&id, alternate_id).await.is_err());
        assert_eq!(
            restored.planner_goals(&id, "default").await.unwrap(),
            original
        );
        let result = restored
            .delete_planner_preset(&id, "default", "Максимум")
            .await
            .unwrap();
        assert_eq!(result["promoted"], future_id);
        assert_eq!(restored.planner_goals(&id, "default").await.unwrap(), other);
        restored
            .delete_planner_preset(&id, "default", "Future")
            .await
            .unwrap();
        assert_eq!(
            restored.planner_presets(&id).await.unwrap()["presets"],
            json!([{"id":"default","name":"Основной"}])
        );
        assert_eq!(
            restored.planner_goals(&id, "default").await.unwrap()["goals"],
            json!([])
        );
        s.save_planner_goal(&id, json!({"goal_id":alternate_goal["goal_id"],"revision":alternate_goal["revision"],"preset_id":alternate_id,"delete":true})).await.unwrap();
        assert_eq!(
            s.planner_goals(&id, alternate_id).await.unwrap()["goals"],
            json!([])
        );
        s.save_planner_goal(&id, json!({"goal_id":goal,"revision":rev,"delete":true}))
            .await
            .unwrap();
        assert_eq!(
            s.planner_goals(&id, "default").await.unwrap()["goals"],
            json!([])
        );
    }
}
