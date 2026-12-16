//! Verified account-owned profile and saved-team state. Social UID never selects an account.
use crate::{onslaught::ACTIVITY_73, player_research::SOCIAL_73};
use anyhow::{Context, Result, ensure};
use auto_artifactarium::{AVATAR_DATA_NOTIFY_73, LOGIN_RESPONSE_73};
use protobuf::CodedInputStream;
#[cfg(test)]
use protobuf::CodedOutputStream;
use serde_json::{Value, json};
use std::collections::BTreeMap;

const TEAM_MEMBERS_73: u16 = 3972;
const TEAM_NAME_73: u16 = 5430;
const TEAM_SWITCH_73: u16 = 21023;

#[derive(Default)]
pub struct State {
    uid: Option<String>,
    profile: Option<Value>,
    onslaught: crate::onslaught::State,
    teams: Option<BTreeMap<u64, Value>>,
}
impl State {
    pub fn reset(&mut self) {
        *self = Self::default();
    }
    pub fn apply(&mut self, command: u16, body: &[u8]) -> Result<Vec<(&'static str, Value)>> {
        if !matches!(
            command,
            27808
                | 23766
                | 9233
                | crate::onslaught::EXALTED_RESPONSE
                | 7193
                | 22660
                | 20143
                | 27798
                | 29481
                | 8831
        ) {
            return Ok(vec![]);
        }
        self.apply_verified(command, body)
    }

    pub fn apply_73(&mut self, command: u16, body: &[u8]) -> Result<Vec<(&'static str, Value)>> {
        if !matches!(
            command,
            LOGIN_RESPONSE_73
                | SOCIAL_73
                | ACTIVITY_73
                | AVATAR_DATA_NOTIFY_73
                | TEAM_NAME_73
                | TEAM_SWITCH_73
                | TEAM_MEMBERS_73
        ) {
            return Ok(vec![]);
        }
        self.apply_verified(command, body)
    }

    fn apply_verified(&mut self, command: u16, body: &[u8]) -> Result<Vec<(&'static str, Value)>> {
        let mut out = Vec::new();
        if matches!(command, 27808 | LOGIN_RESPONSE_73) {
            if let Some(v) = crate::player_research::parse(command, body)? {
                let uid = v["uid"].as_str().context("Missing login UID")?;
                ensure!(
                    self.uid.as_deref().is_none_or(|old| old == uid),
                    "Account changed without session reset"
                );
                self.uid = Some(uid.into());
            }
            return Ok(out);
        }
        if matches!(command, 23766 | 9233 | ACTIVITY_73 | SOCIAL_73)
            && let Some(uid) = &self.uid
            && let Ok(Some(snapshot)) = self.onslaught.apply(command, body, uid)
        {
            out.push(("onslaught_snapshot", snapshot));
        }
        if command == crate::onslaught::EXALTED_RESPONSE
            && self.uid.is_some()
            && let Ok(Some(snapshot)) = self.onslaught.exalted_snapshot(body)
        {
            out.push(("onslaught_exalted_snapshot", snapshot));
        }
        if matches!(command, 7193 | 22660 | 9233 | SOCIAL_73) {
            let Some(uid) = &self.uid else { return Ok(out) };
            let previous = self.profile.clone();
            let mut next = previous.clone().unwrap_or_else(|| json!({"uid":uid}));
            if let Some(v) = crate::player_research::parse(command, body)? {
                if matches!(command, 9233 | SOCIAL_73) {
                    for social in v["social_records"]
                        .as_array()
                        .context("Missing social records")?
                    {
                        if social["uid"].as_str() != Some(uid) {
                            continue;
                        }
                        if let Some(id) = social["profile_picture_raw"]["3"]
                            .as_u64()
                            .filter(|n| *n > 0 && *n <= u32::MAX as u64)
                        {
                            let frame = social["profile_picture_raw"]["4"].as_u64().unwrap_or(0);
                            ensure!(frame <= u32::MAX as u64, "Invalid profile frame");
                            next["profile_picture"] = json!({"id":id,"frame_id":frame});
                        }
                        for field in [
                            "nickname",
                            "signature",
                            "birthday",
                            "name_card_id",
                            "show_avatars",
                            "show_name_card_ids",
                            "achievement_count",
                            "world_level",
                        ] {
                            if !social[field].is_null() {
                                next[field] = social[field].clone();
                            }
                        }
                    }
                } else {
                    if let Some(nickname) = v["top_level_text_fields"].get("8") {
                        next["nickname"] = nickname.clone();
                    }
                    if let Some(world) = v["properties"].get("10019") {
                        next["world_level"] = world["value"].clone();
                    }
                }
            }
            if next.as_object().unwrap().len() > 1 && previous.as_ref() != Some(&next) {
                out.push((
                    if previous.is_some() {
                        "player_profile_changed"
                    } else {
                        "player_profile_snapshot"
                    },
                    json!({"previous":previous,"profile":next,"command_id":command}),
                ));
                self.profile = Some(next);
            }
        }
        if matches!(command, 20143 | AVATAR_DATA_NOTIFY_73) {
            let parsed = if command == AVATAR_DATA_NOTIFY_73 {
                crate::avatar_research::parse_teams_73(body, &[], 5)?
            } else {
                crate::avatar_research::parse_teams(body, &[])?
            };
            let active = if command == AVATAR_DATA_NOTIFY_73 {
                crate::profile_protocol::uint_fields(body, &[15])?
                    .get(&15)
                    .copied()
                    .map(u64::from)
                    .filter(|id| {
                        parsed["teams"]
                            .as_array()
                            .is_some_and(|list| list.iter().any(|team| team["team_id"] == *id))
                    })
            } else {
                None
            };
            let mut teams = BTreeMap::new();
            for team in parsed["teams"].as_array().context("Missing teams")? {
                let mut team = team.clone();
                team["is_active"] = json!(active.map(|id| team["team_id"] == id));
                teams.insert(team["team_id"].as_u64().unwrap(), team);
            }
            ensure!(!teams.is_empty(), "Missing saved-team baseline");
            out.push((
                "team_snapshot",
                json!({"teams":teams.values().collect::<Vec<_>>(),"command_id":command}),
            ));
            self.teams = Some(teams);
        } else if matches!(
            command,
            27798 | 29481 | 8831 | TEAM_NAME_73 | TEAM_SWITCH_73 | TEAM_MEMBERS_73
        ) {
            let Some(teams) = &mut self.teams else {
                return Ok(out);
            };
            let mut next = teams.clone();
            if matches!(command, 29481 | TEAM_MEMBERS_73) {
                let parsed = if command == TEAM_MEMBERS_73 {
                    crate::avatar_research::parse_teams_73(body, &[], 9)?
                } else {
                    crate::avatar_research::parse_teams_72(body, &[], 15)?
                };
                for team in parsed["teams"].as_array().unwrap() {
                    let id = team["team_id"].as_u64().unwrap();
                    let old = next.get(&id).context("Unknown team slot")?;
                    let mut team = team.clone();
                    team["is_active"] = old["is_active"].clone();
                    next.insert(id, team);
                }
            } else {
                ensure!(body.len() <= 65536, "Team update too large");
                let mut input = CodedInputStream::from_bytes(body);
                let (id_field, name_field) = match command {
                    8831 => (2, None),
                    TEAM_SWITCH_73 => (15, None),
                    TEAM_NAME_73 => (13, Some(15)),
                    _ => (8, Some(13)),
                };
                let mut id = None;
                let mut name = None;
                let mut count = 0;
                while let Some(tag) = input.read_raw_tag_or_eof()? {
                    count += 1;
                    ensure!(count <= 128, "Too many team fields");
                    if tag >> 3 == id_field {
                        ensure!(tag & 7 == 0 && id.is_none(), "Invalid team ID");
                        id = Some(u64::from(input.read_uint32()?));
                    } else if name_field == Some(tag >> 3) {
                        ensure!(tag & 7 == 2 && name.is_none(), "Invalid team name");
                        let text = input.read_string()?;
                        ensure!(text.len() <= 4096, "Team name too long");
                        name = Some(text);
                    } else {
                        protobuf::rt::skip_field_for_tag(tag, &mut input)?;
                    }
                }
                let id = id.context("Missing team ID")?;
                ensure!(next.contains_key(&id), "Unknown team slot");
                if name_field.is_none() {
                    for (key, team) in &mut next {
                        team["is_active"] = json!(*key == id);
                    }
                } else {
                    next.get_mut(&id).unwrap()["name"] = json!(name.unwrap_or_default());
                }
            }
            let changes: Vec<_> = next
                .iter()
                .filter(|(id, value)| teams.get(id) != Some(*value))
                .map(|(id, value)| json!({"previous":teams[id],"team":value}))
                .collect();
            if !changes.is_empty() {
                out.push((
                    "team_changed",
                    json!({"changes":changes,"command_id":command}),
                ));
                *teams = next;
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wire(f: impl FnOnce(&mut CodedOutputStream<'_>)) -> Vec<u8> {
        let mut bytes = vec![];
        {
            let mut w = CodedOutputStream::vec(&mut bytes);
            f(&mut w);
            w.flush().unwrap();
        }
        bytes
    }
    #[test]
    fn verified_73_login_filters_foreign_social_and_updates_team_state() {
        let mut s = State::default();
        s.apply_73(
            LOGIN_RESPONSE_73,
            &wire(|w| w.write_uint32(9, 700000001).unwrap()),
        )
        .unwrap();
        let card = |uid| {
            wire(|w| {
                w.write_uint32(1, uid).unwrap();
                w.write_string(2, "Test").unwrap();
            })
        };
        let social = |uid| wire(|w| w.write_bytes(6, &card(uid)).unwrap());
        assert!(
            s.apply_73(SOCIAL_73, &social(700000002))
                .unwrap()
                .is_empty()
        );
        assert!(s.apply(SOCIAL_73, &social(700000001)).unwrap().is_empty());
        assert_eq!(
            s.apply_73(SOCIAL_73, &social(700000001)).unwrap()[0].1["profile"]["nickname"],
            "Test"
        );
        let body = wire(|w| {
            w.write_uint32(15, 1).unwrap();
            for id in 1..=2 {
                let team = wire(|t| {
                    t.write_uint64(2, 42).unwrap();
                    t.write_string(15, "A").unwrap();
                });
                let entry = wire(|t| {
                    t.write_uint32(1, id).unwrap();
                    t.write_bytes(2, &team).unwrap();
                });
                w.write_bytes(5, &entry).unwrap();
            }
        });
        let result = s.apply_73(AVATAR_DATA_NOTIFY_73, &body).unwrap();
        assert_eq!(result[0].1["teams"][0]["is_active"], true);
        let rename = wire(|w| {
            w.write_uint32(13, 1).unwrap();
            w.write_string(15, "B").unwrap();
        });
        assert_eq!(
            s.apply_73(TEAM_NAME_73, &rename).unwrap()[0].1["changes"][0]["team"]["name"],
            "B"
        );
        assert!(s.apply_73(TEAM_NAME_73, &rename).unwrap().is_empty());
        assert_eq!(
            s.apply_73(TEAM_SWITCH_73, &[120, 2]).unwrap()[0].1["changes"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert!(s.apply_73(8831, &[16, 1]).unwrap().is_empty());
    }
    #[test]
    fn foreign_social_card_cannot_overwrite_login_or_own_profile() {
        let mut state = State::default();
        state
            .apply(27808, &wire(|w| w.write_uint32(9, 700000001).unwrap()))
            .unwrap();
        state
            .apply(7193, &wire(|w| w.write_string(8, "Owner").unwrap()))
            .unwrap();
        let social = wire(|w| {
            w.write_uint32(1, 800000001).unwrap();
            w.write_string(2, "Other").unwrap();
        });
        assert!(
            state
                .apply(9233, &wire(|w| w.write_bytes(2, &social).unwrap()))
                .unwrap()
                .is_empty()
        );
        assert_eq!(state.profile.as_ref().unwrap()["nickname"], "Owner");
        state.reset();
        assert!(
            state
                .apply(7193, &wire(|w| w.write_string(8, "Unbound").unwrap()))
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn own_social_decoration_preserves_picture_and_frame_ids() {
        let mut state = State::default();
        state
            .apply(27808, &wire(|w| w.write_uint32(9, 700000001).unwrap()))
            .unwrap();
        let picture = wire(|w| {
            w.write_uint32(3, 10400).unwrap();
            w.write_uint32(4, 100017).unwrap();
        });
        let social = wire(|w| {
            w.write_uint32(1, 700000001).unwrap();
            w.write_bytes(25, &picture).unwrap();
        });
        state
            .apply(9233, &wire(|w| w.write_bytes(2, &social).unwrap()))
            .unwrap();
        assert_eq!(
            state.profile.as_ref().unwrap()["profile_picture"],
            json!({"id":10400,"frame_id":100017})
        );
    }
    #[test]
    fn rename_empty_slot_switch_and_remove_last_member() {
        let mut state = State::default();
        let entry = wire(|w| {
            w.write_uint32(1, 10).unwrap();
            w.write_bytes(2, &[]).unwrap();
        });
        let snapshot = state
            .apply(20143, &wire(|w| w.write_bytes(5, &entry).unwrap()))
            .unwrap();
        assert_eq!(snapshot[0].1["teams"][0]["members"], json!([]));
        assert!(snapshot[0].1["teams"][0]["is_active"].is_null());
        let renamed = state
            .apply(
                27798,
                &wire(|w| {
                    w.write_uint32(8, 10).unwrap();
                    w.write_string(13, "Test").unwrap();
                }),
            )
            .unwrap();
        assert_eq!(renamed[0].1["changes"][0]["team"]["name"], "Test");
        state.apply(8831, &[16, 10]).unwrap();
        let member_team = wire(|w| {
            w.write_string(2, "Test").unwrap();
            w.write_uint64(12, u64::MAX).unwrap();
        });
        let member_entry = wire(|w| {
            w.write_uint32(1, 10).unwrap();
            w.write_bytes(2, &member_team).unwrap();
        });
        let added = state
            .apply(29481, &wire(|w| w.write_bytes(15, &member_entry).unwrap()))
            .unwrap();
        assert_eq!(
            added[0].1["changes"][0]["team"]["members"][0]["guid"],
            u64::MAX.to_string()
        );
        let cleared = state
            .apply(29481, &wire(|w| w.write_bytes(15, &entry).unwrap()))
            .unwrap();
        assert_eq!(cleared[0].1["changes"][0]["team"]["members"], json!([]));
        assert_eq!(cleared[0].1["changes"][0]["team"]["is_active"], true);
        assert!(state.apply(8831, &[16, 2]).is_err());
    }
}
