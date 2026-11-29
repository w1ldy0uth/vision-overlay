use anyhow::{Context, Result, ensure};
use axum::{Extension, body::Body, http::header, response::Response};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, RwLock},
    time::Duration,
};
use tokio::sync::watch;

const BUNDLED: &[u8] = include_bytes!("../../../web/public/endgame/schedules.json");
const FEED: &str = "https://raw.githubusercontent.com/w1ldy0uth/vision-overlay/refs/heads/main/web/public/endgame/schedules.json";
const LIMIT: usize = 512 * 1024;

pub struct Schedules {
    cache: PathBuf,
    current: RwLock<Package>,
}

struct Package {
    revision: u64,
    bytes: Arc<Vec<u8>>,
}

impl Schedules {
    pub fn open(cache: PathBuf) -> Result<Self> {
        let seed = package(BUNDLED.to_vec()).context("Invalid bundled endgame schedules")?;
        let last_good = (|| -> Result<Package> {
            let mut bytes = Vec::new();
            fs::File::open(&cache)?
                .take((LIMIT + 1) as u64)
                .read_to_end(&mut bytes)?;
            package(bytes)
        })();
        let current = last_good
            .ok()
            .filter(|cached| cached.revision > seed.revision)
            .unwrap_or(seed);
        Ok(Self {
            cache,
            current: RwLock::new(current),
        })
    }

    fn install(&self, bytes: Vec<u8>) -> Result<()> {
        let candidate = package(bytes)?;
        let mut current = self.current.write().unwrap();
        if candidate.revision <= current.revision {
            return Ok(());
        }
        let dir = self
            .cache
            .parent()
            .context("Endgame cache directory missing")?;
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&candidate.bytes)?;
        file.as_file().sync_all()?;
        file.persist(&self.cache)?;
        *current = candidate;
        Ok(())
    }

    pub async fn refresh(self: Arc<Self>, mut shutdown: watch::Receiver<bool>) {
        let client = match reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
        {
            Ok(client) => client,
            Err(error) => {
                crate::app_log!("Endgame schedule client unavailable: {error}");
                return;
            }
        };
        let mut timer = tokio::time::interval(Duration::from_secs(900));
        let mut unavailable = false;
        loop {
            tokio::select! {
                _ = shutdown.changed() => break,
                _ = timer.tick() => {
                    let result = tokio::select! {
                        _ = shutdown.changed() => break,
                        result = self.fetch(&client, FEED) => result,
                    };
                    if let Err(error) = result {
                        if !unavailable {
                            crate::app_log!("Endgame schedule refresh failed; retaining last valid package: {error}");
                        }
                        unavailable = true;
                    } else {
                        unavailable = false;
                    }
                }
            }
        }
    }

    async fn fetch(&self, client: &reqwest::Client, feed: &str) -> Result<()> {
        let mut response = client.get(feed).send().await?.error_for_status()?;
        ensure!(
            response.status().is_success(),
            "Unexpected schedule feed status"
        );
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(
                bytes.len() + chunk.len() <= LIMIT,
                "Schedule package exceeds size limit"
            );
            bytes.extend_from_slice(&chunk);
        }
        self.install(bytes)
    }
}

pub async fn blob(schedules: Option<Extension<Arc<Schedules>>>) -> Response {
    let body = schedules.map_or_else(
        || BUNDLED.to_vec(),
        |Extension(store)| {
            let bytes = store.current.read().unwrap().bytes.clone();
            bytes.as_ref().clone()
        },
    );
    Response::builder()
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(body))
        .unwrap()
}

fn list(value: &Value) -> Result<&[Value]> {
    value
        .as_array()
        .map(Vec::as_slice)
        .context("Expected schedule array")
}

fn positive(value: &Value) -> bool {
    value
        .as_u64()
        .is_some_and(|n| n > 0 && n <= u64::from(u32::MAX))
}

fn text(value: &Value) -> bool {
    value.as_str().is_some_and(|word| !word.trim().is_empty())
}

fn timestamp(value: &Value) -> Result<&str> {
    let s = value.as_str().context("Missing cycle date")?;
    let bytes = s.as_bytes();
    ensure!(
        bytes.len() == 19
            && bytes.iter().enumerate().all(|(i, b)| match i {
                4 | 7 => *b == b'-',
                10 => *b == b' ',
                13 | 16 => *b == b':',
                _ => b.is_ascii_digit(),
            }),
        "Invalid cycle date format"
    );
    let number = |start: usize, end: usize| s[start..end].parse::<u8>().unwrap();
    time::Date::from_calendar_date(s[..4].parse()?, number(5, 7).try_into()?, number(8, 10))?;
    time::Time::from_hms(number(11, 13), number(14, 16), number(17, 19))?;
    Ok(s)
}

fn package(bytes: Vec<u8>) -> Result<Package> {
    ensure!(bytes.len() <= LIMIT, "Schedule package exceeds size limit");
    let data: Value = serde_json::from_slice(&bytes)?;
    ensure!(
        data["schema_version"] == 1 && data.as_object().is_some_and(|root| root.len() == 5),
        "Unknown schedule package schema"
    );
    let revision = data["revision"]
        .as_u64()
        .filter(|n| *n > 0 && *n < (1 << 53))
        .context("Invalid schedule revision")?;
    for mode in ["abyss", "theater", "onslaught"] {
        let cycles = list(&data[mode])?;
        ensure!(!cycles.is_empty(), "Missing {mode} schedules");
        let mut last = "";
        let mut ids = std::collections::BTreeSet::new();
        for cycle in cycles {
            let start = timestamp(&cycle["starts_server_time"])?;
            let end = timestamp(&cycle["ends_server_time_inclusive"])?;
            ensure!(
                cycle["schema_version"] == 1
                    && positive(&cycle["schedule_id"])
                    && ids.insert(cycle["schedule_id"].as_u64().unwrap())
                    && start > last
                    && start <= end,
                "Overlapping, unsorted or invalid {mode} cycle"
            );
            validate_cycle(mode, cycle)?;
            last = end;
        }
    }
    Ok(Package {
        revision,
        bytes: Arc::new(bytes),
    })
}

fn validate_cycle(mode: &str, cycle: &Value) -> Result<()> {
    match mode {
        "abyss" => {
            let floors = list(&cycle["floors"])?;
            ensure!(!floors.is_empty(), "Missing Abyss floors");
            for floor in floors {
                ensure!(
                    positive(&floor["floor"])
                        && list(&floor["buffs"])?.iter().all(|buff| text(&buff["text"])
                            && (buff["half"].is_null() || positive(&buff["half"]))),
                    "Invalid Abyss floor"
                );
                let chambers = list(&floor["chambers"])?;
                ensure!(!chambers.is_empty(), "Missing Abyss chambers");
                for room in chambers {
                    let halves = list(&room["halves"])?;
                    ensure!(
                        positive(&room["chamber"]) && positive(&room["level"]) && halves.len() == 2,
                        "Invalid Abyss chamber"
                    );
                    for half in halves {
                        ensure!(
                            positive(&half["half"])
                                && list(&half["enemies"])?.iter().all(|enemy| positive(
                                    &enemy["describe_id"]
                                ) && text(
                                    &enemy["name"]
                                )),
                            "Invalid Abyss enemies"
                        );
                    }
                }
            }
        }
        "theater" => {
            let elements = list(&cycle["elements"])?;
            ensure!(
                !elements.is_empty()
                    && elements.iter().all(|element| matches!(
                        element.as_str(),
                        Some("Fire" | "Water" | "Wind" | "Ice" | "Rock" | "Electric" | "Grass")
                    )),
                "Invalid Theater elements"
            );
            for key in ["opening", "guests"] {
                ensure!(
                    list(&cycle[key])?.iter().all(positive),
                    "Invalid Theater roster"
                );
            }
            for stage in list(&cycle["stages"])? {
                ensure!(text(&stage["title"]), "Invalid Theater stage");
                for variant in list(&stage["variants"])? {
                    ensure!(
                        text(&variant["label"]) && list(&variant["enemies"])?.iter().all(text),
                        "Invalid Theater enemies"
                    );
                }
            }
        }
        _ => {
            let bosses = list(&cycle["bosses"])?;
            ensure!(
                text(&cycle["name"]) && bosses.len() == 3,
                "Invalid Onslaught roster"
            );
            for boss in bosses {
                let forms = list(&boss["forms"])?;
                ensure!(
                    positive(&boss["id"])
                        && text(&boss["name"])
                        && text(&boss["icon"])
                        && forms.len() == 3
                        && forms.iter().all(text)
                        && list(&boss["advantages"])?.iter().all(text)
                        && (boss["disadvantages"].is_null()
                            || list(&boss["disadvantages"])?.iter().all(text)),
                    "Invalid Onslaught boss"
                );
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn newer_valid_package_survives_reopen_and_rejected_updates() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("last-good.json");
        let store = Schedules::open(cache.clone()).unwrap();
        let mut next: Value = serde_json::from_slice(BUNDLED).unwrap();
        let next_revision = next["revision"].as_u64().unwrap() + 1;
        next["revision"] = json!(next_revision);
        let good = serde_json::to_vec(&next).unwrap();
        store.install(good.clone()).unwrap();
        assert_eq!(fs::read(&cache).unwrap(), good);

        next["revision"] = json!(next_revision + 1);
        next["theater"][1]["starts_server_time"] =
            next["theater"][0]["ends_server_time_inclusive"].clone();
        assert!(store.install(serde_json::to_vec(&next).unwrap()).is_err());
        assert!(store.install(b"truncated".to_vec()).is_err());
        store.install(BUNDLED.to_vec()).unwrap();
        assert_eq!(store.current.read().unwrap().revision, next_revision);
        assert_eq!(
            Schedules::open(cache)
                .unwrap()
                .current
                .read()
                .unwrap()
                .bytes
                .as_ref(),
            &good
        );
    }

    #[tokio::test]
    async fn scheduled_download_changes_the_served_package_without_restart() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Schedules::open(directory.path().join("schedules.json")).unwrap());
        let mut candidate: Value = serde_json::from_slice(BUNDLED).unwrap();
        let seed = candidate["revision"].as_u64().unwrap();
        candidate["revision"] = json!(seed + 1);
        let app = axum::Router::new()
            .route("/schedules", axum::routing::get(blob))
            .route(
                "/feed",
                axum::routing::get(move || async move { axum::Json(candidate) }),
            )
            .layer(Extension(store.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let revision = || async {
            let response = client
                .get(format!("{base}/schedules"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            response.json::<Value>().await.unwrap()["revision"]
                .as_u64()
                .unwrap()
        };
        assert_eq!(revision().await, seed);
        store.fetch(&client, &format!("{base}/feed")).await.unwrap();
        assert_eq!(revision().await, seed + 1);
        assert!(
            store
                .fetch(&client, &format!("{base}/missing"))
                .await
                .is_err()
        );
        assert_eq!(revision().await, seed + 1);
        server.abort();
    }
}
