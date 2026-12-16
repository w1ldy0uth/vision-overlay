use crate::profile_protocol::uint_fields;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

// Current PC 7.2 TowerAllDataRsp. Field 11 describes the previous schedule;
// the current repeating floors are identified by their opening times in field 2.
pub const COMMAND: u16 = 5207;
pub const SUMMARY_73: u16 = 2214;

/// The 7.3 seasonal summary already contains the current total and last chamber.
pub fn summary_73(body: &[u8]) -> Result<Value> {
    ensure!(body.len() <= 256, "Oversized Abyss summary");
    let fields = uint_fields(body, &[1, 6, 7, 11, 13, 14])?;
    let schedule = *fields
        .get(&11)
        .filter(|&&id| id > 0)
        .context("Missing Abyss cycle")?;
    let starts = *fields.get(&14).context("Missing Abyss start")?;
    let ends = *fields.get(&13).context("Missing Abyss end")?;
    ensure!(
        starts >= 1_600_000_000 && ends > starts && ends - starts <= 40 * 86400,
        "Invalid Abyss cycle dates"
    );
    let stars = fields.get(&6).copied().unwrap_or(0);
    let floor = fields.get(&7).copied().unwrap_or(0);
    let chamber = fields.get(&1).copied().unwrap_or(0);
    let reached = match (floor, chamber) {
        (0..=8, 0..=3) if stars == 0 => None,
        (9..=12, 1..=3) if stars <= (floor - 9) * 9 + chamber * 3 => Some((floor, chamber)),
        _ => anyhow::bail!("Invalid Abyss summary progress"),
    };
    Ok(json!({
        "schedule_id":schedule,"starts_unix_s":starts,"ends_unix_s":ends,"stars":stars,
        "floor":reached.map(|(floor,_)|floor),"chamber":reached.map(|(_,chamber)|chamber)
    }))
}

pub fn snapshot(body: &[u8]) -> Result<Value> {
    use crate::profile_protocol::nested;
    ensure!(body.len() <= 32768, "Oversized Abyss response");
    let header = uint_fields(body, &[5, 6, 9, 257])?;
    ensure!(
        header.get(&9).copied().unwrap_or(0) == 0,
        "Abyss request failed"
    );
    let schedule = *header
        .get(&6)
        .filter(|&&id| id > 0)
        .context("Missing Abyss cycle")?;
    let starts = *header.get(&257).context("Missing Abyss start")?;
    let ends = *header.get(&5).context("Missing Abyss end")?;
    ensure!(
        starts >= 1_600_000_000 && ends > starts && ends - starts <= 40 * 86400,
        "Invalid Abyss cycle dates"
    );

    let nested_fields = nested(body)?;
    let mut seasonal = BTreeSet::new();
    for (_, entry) in nested_fields.iter().filter(|(field, _)| *field == 2) {
        let pair = uint_fields(entry, &[1, 2])?;
        if pair
            .get(&2)
            .is_some_and(|&opens| (starts..=ends).contains(&opens))
        {
            let id = *pair
                .get(&1)
                .filter(|&&id| id > 0)
                .context("Missing Abyss floor")?;
            ensure!(seasonal.insert(id), "Duplicate seasonal floor");
        }
    }
    ensure!(seasonal.len() == 4, "Unexpected set of Abyss floors");
    let mut records = BTreeMap::new();
    for (_, record) in nested_fields.iter().filter(|(field, _)| *field == 14) {
        let id = *uint_fields(record, &[2])?
            .get(&2)
            .context("Missing Abyss record floor")?;
        if !seasonal.contains(&id) {
            continue;
        }
        let mut chambers = BTreeMap::new();
        for (_, entry) in nested(record)?
            .into_iter()
            .filter(|(field, _)| *field == 11)
        {
            let pair = uint_fields(&entry, &[1, 2])?;
            let chamber = *pair
                .get(&1)
                .filter(|&&id| id > 0)
                .context("Missing Abyss chamber")?;
            let stars = pair.get(&2).copied().unwrap_or(0);
            ensure!(
                stars <= 3 && chambers.insert(chamber, stars).is_none(),
                "Invalid Abyss chamber result"
            );
        }
        ensure!(
            chambers.len() <= 3 && records.insert(id, chambers).is_none(),
            "Invalid Abyss floor record"
        );
    }
    let mut stars = 0;
    let mut reached = None;
    for (index, id) in seasonal.into_iter().enumerate() {
        if let Some(chambers) = records.get(&id).filter(|chambers| !chambers.is_empty()) {
            stars += chambers.values().sum::<u32>();
            reached = Some((9 + index, chambers.len()));
        }
    }
    Ok(
        json!({"schedule_id":schedule,"starts_unix_s":starts,"ends_unix_s":ends,"stars":stars,
        "floor":reached.map(|(floor,_)|floor),"chamber":reached.map(|(_,chamber)|chamber)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use protobuf::CodedOutputStream;

    fn summary(fields: &[(u32, u32)]) -> Result<Value> {
        let mut bytes = Vec::new();
        {
            let mut out = CodedOutputStream::vec(&mut bytes);
            for &(field, value) in fields {
                out.write_uint32(field, value)?;
            }
            out.flush()?;
        }
        summary_73(&bytes)
    }

    #[test]
    fn seasonal_summary_checks_cycle_and_progress() {
        let mut fields = vec![(11, 126), (13, 1_800_068_399), (14, 1_797_390_000)];
        let empty = summary(&fields).unwrap();
        assert_eq!(empty["stars"], 0);
        assert!(empty["floor"].is_null());

        fields.extend([(1, 3), (6, 36), (7, 12)]);
        let cleared = summary(&fields).unwrap();
        assert_eq!(cleared["stars"], 36);
        assert_eq!(cleared["floor"], 12);
        assert_eq!(cleared["chamber"], 3);

        fields[4] = (6, 37);
        assert!(summary(&fields).is_err());
        assert!(summary(&fields[1..3]).is_err());
    }
}
