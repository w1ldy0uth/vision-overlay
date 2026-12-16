//! Independent, versioned snapshots of the user's builds. No references to mutable gear rows.
use crate::Store;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use uuid::Uuid;

fn number(v: &Value, min: u64, max: u64) -> bool {
    v.as_u64().is_some_and(|n| (min..=max).contains(&n))
}

fn level(v: &Value, max: u64) -> bool {
    number(&v["level"], 1, max) && number(&v["ascension"], 0, 6)
}

fn valid_build(v: &Value) -> bool {
    number(&v["avatar_id"], 10000001, 10000899)
        && level(v, 100)
        && number(&v["skill_depot_id"], 1, 999999)
        && number(&v["constellation"], 0, 6)
        && v["skill_levels"].as_object().is_some_and(|map| {
            map.len() <= 10
                && map
                    .iter()
                    .all(|(id, n)| id.parse::<u32>().is_ok() && number(n, 1, 10))
        })
        && (v["weapon"].is_null()
            || (number(&v["weapon"]["item_id"], 11000, 15999)
                && level(&v["weapon"], 90)
                && number(&v["weapon"]["refinement"], 1, 5)))
        && v["artifacts"].as_object().is_some_and(|map| {
            map.iter().all(|(slot, a)| {
                matches!(
                    slot.as_str(),
                    "EQUIP_BRACER"
                        | "EQUIP_NECKLACE"
                        | "EQUIP_SHOES"
                        | "EQUIP_RING"
                        | "EQUIP_DRESS"
                ) && number(&a["item_id"], 1, 9999999)
                    && number(&a["level"], 0, 20)
                    && number(&a["main_prop_id"], 1, 999999)
                    && a["append_prop_ids"].as_array().is_some_and(|ids| {
                        ids.len() <= 9 && ids.iter().all(|id| number(id, 1, 9999999))
                    })
            })
        })
}

impl Store {
    pub async fn character_builds(&mut self, profile: &str) -> Result<Value> {
        let rows: Vec<(String,i64,String,String)> = sqlx::query_as(
            "SELECT build_id,revision,name,build_json FROM character_builds WHERE profile_id=? ORDER BY updated_ms DESC,build_id")
            .bind(profile).fetch_all(&mut self.connection).await?;
        let mut builds = Vec::new();
        for (id, revision, name, raw) in rows {
            let build: Value = serde_json::from_str(&raw)?;
            builds.push(json!({"id":id,"revision":revision,"name":name,"build":build}));
        }
        Ok(json!({"builds":builds}))
    }

    pub async fn save_character_build(&mut self, profile: &str, request: Value) -> Result<Value> {
        let existing = request.get("id").is_some();
        let id = if existing {
            request["id"]
                .as_str()
                .context("Missing ID")?
                .parse::<Uuid>()?
        } else {
            Uuid::new_v4()
        }
        .to_string();
        let revision = if existing {
            request["revision"].as_i64().context("Missing revision")?
        } else {
            0
        };
        if request.get("delete").is_some() {
            ensure!(existing && request["delete"] == true, "Invalid deletion");
            let deleted = sqlx::query(
                "DELETE FROM character_builds WHERE profile_id=? AND build_id=? AND revision=?",
            )
            .bind(profile)
            .bind(&id)
            .bind(revision)
            .execute(&mut self.connection)
            .await?;
            ensure!(deleted.rows_affected() == 1, "Build changed or missing");
            return Ok(json!({"deleted":id}));
        }
        let name = request["name"].as_str().context("Missing name")?.trim();
        let build = &request["build"];
        ensure!(
            !name.is_empty()
                && name.chars().count() <= 80
                && !name.chars().any(char::is_control)
                && valid_build(build),
            "Invalid build"
        );
        let timestamp = crate::ingest::now_ms();
        if existing {
            let changed=sqlx::query("UPDATE character_builds SET revision=revision+1,name=?,build_json=?,updated_ms=? WHERE profile_id=? AND build_id=? AND revision=?")
                .bind(name).bind(build.to_string()).bind(timestamp).bind(profile).bind(&id).bind(revision).execute(&mut self.connection).await?;
            ensure!(changed.rows_affected() == 1, "Build changed or missing");
        } else {
            sqlx::query("INSERT INTO character_builds(profile_id,build_id,revision,name,build_json,updated_ms) VALUES(?,?,1,?,?,?)")
                .bind(profile).bind(&id).bind(name).bind(build.to_string()).bind(timestamp).execute(&mut self.connection).await?;
        }
        Ok(json!({"id":id,"name":name,"revision":revision+1,"build":build}))
    }
}

#[tokio::test]
async fn builds_survive_restart_and_protect_other_profiles_and_stale_edits() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let mut store = Store::open(&path).await.unwrap();
    sqlx::query("INSERT INTO profiles VALUES('a','genshin','test','os_euro','711111111'),('b','genshin','test','os_euro','722222222')")
        .execute(&mut store.connection).await.unwrap();
    let request = json!({"name":"Initial","build":{"avatar_id":10000002,"level":90,"ascension":6,"constellation":0,"skill_depot_id":201,"skill_levels":{"10024":7},"weapon":null,"artifacts":{}}});
    let first = store.save_character_build("a", request).await.unwrap();
    store.close().await.unwrap();
    let mut store = Store::open(&path).await.unwrap();
    assert_eq!(
        store.character_builds("a").await.unwrap()["builds"][0],
        first
    );
    assert_eq!(
        store.character_builds("b").await.unwrap()["builds"],
        json!([])
    );
    let mut edit = first.clone();
    edit["name"] = json!("Updated");
    assert!(store.save_character_build("b", edit.clone()).await.is_err());
    let saved = store.save_character_build("a", edit).await.unwrap();
    let mut delete = json!({"id":first["id"],"revision":1,"delete":true});
    assert!(
        store
            .save_character_build("a", delete.clone())
            .await
            .is_err()
    );
    delete["revision"] = saved["revision"].clone();
    assert!(
        store
            .save_character_build("b", delete.clone())
            .await
            .is_err()
    );
    store.save_character_build("a", delete).await.unwrap();
    assert_eq!(
        store.character_builds("a").await.unwrap()["builds"],
        json!([])
    );
}
