use crate::ApiState;
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct GoalQuery {
    preset_id: Option<String>,
}

fn authorized(state: &ApiState, headers: &HeaderMap) -> bool {
    headers.get("origin").and_then(|v| v.to_str().ok())
        == Some(format!("http://127.0.0.1:{}", state.port).as_str())
        && headers.get("x-vision-control").is_some_and(|v| v == "1")
}

pub async fn presets(State(s): State<ApiState>, Path(id): Path<String>) -> Response {
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match w.lock().await.planner_presets(&id).await {
        Ok(v) => Json(v).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn save_preset(
    State(s): State<ApiState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if !authorized(&s, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    if let Some(delete) = body.get("delete") {
        let (Some(preset), Some(name)) = (body["id"].as_str(), body["name"].as_str()) else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        if delete != true {
            return StatusCode::BAD_REQUEST.into_response();
        }
        return match w
            .lock()
            .await
            .delete_planner_preset(&id, preset, name)
            .await
        {
            Ok(v) => Json(v).into_response(),
            Err(_) => StatusCode::CONFLICT.into_response(),
        };
    }
    match w.lock().await.save_planner_preset(&id, body).await {
        Ok(v) => Json(v).into_response(),
        Err(_) => (StatusCode::CONFLICT, Json(json!({"error":{"message":"Не удалось сохранить пресет. Проверьте, свободно ли название и не достигнут ли лимит пресетов."}}))).into_response(),
    }
}

pub async fn list(
    State(s): State<ApiState>,
    Path(id): Path<String>,
    Query(query): Query<GoalQuery>,
) -> Response {
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match w
        .lock()
        .await
        .planner_goals(&id, query.preset_id.as_deref().unwrap_or("default"))
        .await
    {
        Ok(v) => Json(v).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
pub async fn save(
    State(s): State<ApiState>,
    Path(id): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Response {
    if !authorized(&s, &h) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    if v["delete"] != true
        && v["values"]["entity_key"]
            .as_str()
            .is_some_and(|key| key.starts_with("catalog-"))
        && !s.catalogs.as_ref().map_or_else(
            || {
                crate::bundled_catalog()
                    .is_some_and(|catalog| valid_reference(&v["values"], &catalog))
            },
            |catalog| catalog.validate_planner_reference(&v["values"]),
        )
    {
        return (
            StatusCode::CONFLICT,
            Json(json!({"error":{"message":"Цель больше не доступна в справочнике."}})),
        )
            .into_response();
    }
    match w.lock().await.save_planner_goal(&id,v).await {
        Ok(v)=>Json(v).into_response(),
        Err(_)=>(StatusCode::CONFLICT,Json(json!({"error":{"message":"Не удалось сохранить цель: данные изменились или цель некорректна. Обновите список и проверьте параметры."}}))).into_response(),
    }
}

pub(crate) fn valid_reference(goal: &Value, catalog: &Value) -> bool {
    let (Some(key), Some(collection)) = (goal["entity_key"].as_str(), goal["collection"].as_str())
    else {
        return false;
    };
    let progression = &catalog["progression"];
    if collection == "weapons" {
        return key.strip_prefix("catalog-weapon:").is_some_and(|id| {
            let path = progression["weaponPaths"][id].to_string();
            let rarity = catalog["rarities"][id].to_string();
            id.len() == 5
                && id
                    .parse::<u32>()
                    .is_ok_and(|id| (11000..16000).contains(&id))
                && catalog["names"][id].as_str().is_some()
                && catalog["items"][id]["weaponType"]
                    .as_str()
                    .is_some_and(|t| t.starts_with("WEAPON_") && t != "WEAPON_CROSSBOW")
                && progression["weaponPromotions"][path]["0"].is_object()
                && catalog["leveling"]["weaponExp"][rarity].is_object()
        });
    }
    let Some(id) = key
        .strip_prefix("catalog-avatar:")
        .filter(|_| collection == "characters")
    else {
        return false;
    };
    let meta = &catalog["avatarMetadata"][id];
    let depot = &meta["skillDepotId"];
    let path = progression["avatarPaths"][id].to_string();
    let skills = &catalog["skillDepots"][depot.to_string()];
    id.parse::<u32>()
        .is_ok_and(|id| id < 10000900 && ![10000005, 10000007, 10000134, 10000135].contains(&id))
        && meta["useType"] == "AVATAR_FORMAL"
        && catalog["avatarNames"][id].as_str().is_some()
        && catalog["avatarIcons"][id].as_str().is_some()
        && progression["avatarPromotions"][path]["0"].is_object()
        && depot.is_u64()
        && goal["skill_depot_id"] == *depot
        && skills.is_object()
        && goal["talents"].as_object().is_some_and(|talents| {
            talents.keys().all(|id| {
                id.parse::<u64>().is_ok_and(|id| {
                    let group =
                        catalog["skillMetadata"][id.to_string()]["proudSkillGroupId"].to_string();
                    id > 0
                        && progression["talentLevels"][group].is_object()
                        && (skills["energySkill"].as_u64() == Some(id)
                            || skills["skills"].as_array().is_some_and(|list| {
                                list.iter().any(|skill| skill.as_u64() == Some(id))
                            }))
                })
            })
        })
}

pub async fn builds(State(s): State<ApiState>, Path(id): Path<String>) -> Response {
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match w.lock().await.character_builds(&id).await {
        Ok(v) => Json(v).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

pub async fn save_build(
    State(s): State<ApiState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if !authorized(&s, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(w) = s.writer else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match w.lock().await.save_character_build(&id, body).await {
        Ok(v) => Json(v).into_response(),
        Err(_) => StatusCode::CONFLICT.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_goals_require_a_playable_target_and_its_own_talents() {
        let mut catalog: Value =
            serde_json::from_str(include_str!("../../../web/tests/fixtures/leveling.json"))
                .unwrap();
        catalog["avatarNames"] = json!({"10000137":"Valery"});
        catalog["avatarIcons"] = json!({"10000137":"avatar"});
        catalog["names"] = json!({"11501":"Sword"});
        catalog["items"] = json!({"11501":{"weaponType":"WEAPON_SWORD_ONE_HAND"}});
        let mut character = json!({"collection":"characters","entity_key":"catalog-avatar:10000137","skill_depot_id":13701,"talents":{"30601":6}});
        assert!(valid_reference(&character, &catalog));
        character["talents"] = json!({"999999": 6});
        assert!(!valid_reference(&character, &catalog));
        character["talents"] = json!({});
        character["skill_depot_id"] = json!(7001);
        assert!(!valid_reference(&character, &catalog));
        let weapon = json!({"collection":"weapons","entity_key":"catalog-weapon:11501"});
        assert!(valid_reference(&weapon, &catalog));
        catalog["progression"]["weaponPaths"]["20001"] = json!(11501);
        catalog["rarities"]["20001"] = json!(5);
        catalog["names"]["20001"] = json!("Test weapon");
        catalog["items"]["20001"] = catalog["items"]["11501"].clone();
        assert!(!valid_reference(
            &json!({"collection":"weapons","entity_key":"catalog-weapon:20001"}),
            &catalog
        ));
        catalog["items"]["11501"]["weaponType"] = json!("WEAPON_CROSSBOW");
        assert!(!valid_reference(&weapon, &catalog));
    }
}
