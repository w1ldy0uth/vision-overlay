//! GachaRsp for protocols 7.2 and 7.3. Only the primary reward is exported.
use anyhow::{Context, Result, ensure};
use protobuf::CodedInputStream;
use serde_json::{Value, json};
const WISH_72: u16 = 6373;
const WISH_73: u16 = 24736;

pub fn matches_response(protocol_73: bool, command: u16) -> bool {
    command == if protocol_73 { WISH_73 } else { WISH_72 }
}

fn item(bytes: &[u8]) -> Result<Value> {
    let mut input = CodedInputStream::from_bytes(bytes);
    let (mut id, mut count) = (None, None);
    while let Some(tag) = input.read_raw_tag_or_eof()? {
        match tag {
            8 => {
                ensure!(id.is_none(), "Duplicate wish item");
                id = Some(input.read_uint32()?);
            }
            16 => {
                ensure!(count.is_none(), "Duplicate wish count");
                count = Some(input.read_uint32()?);
            }
            _ => protobuf::rt::skip_field_for_tag(tag, &mut input)?,
        }
    }
    ensure!(
        id.is_some_and(|n| n > 0) && count == Some(1),
        "Invalid wish reward"
    );
    Ok(json!({"item_id":id.unwrap(),"count":1}))
}
pub fn parse(command: u16, body: &[u8]) -> Result<Option<Value>> {
    // Protobuf tags include the wire type. The reward's inner ItemParam is unchanged.
    let (size_tag, banner_tag, type_tag, result_tag, primary_tag) = match command {
        WISH_72 => (5 << 3, 12 << 3, 13 << 3, (14 << 3) | 2, (9 << 3) | 2),
        WISH_73 => (12 << 3, 10 << 3, 15 << 3, (13 << 3) | 2, (15 << 3) | 2),
        _ => return Ok(None),
    };
    ensure!(body.len() <= 262144, "Oversized wish response");
    let mut input = CodedInputStream::from_bytes(body);
    let (mut count, mut banner, mut kind) = (None, None, None);
    let mut results = Vec::new();
    let mut fields = 0;
    while let Some(tag) = input.read_raw_tag_or_eof()? {
        fields += 1;
        ensure!(fields <= 1024, "Too many wish fields");
        match tag {
            t if t == size_tag => {
                ensure!(count.is_none(), "Duplicate wish size");
                count = Some(input.read_uint32()?);
            }
            t if t == banner_tag => {
                ensure!(banner.is_none(), "Duplicate wish banner");
                banner = Some(input.read_uint32()?);
            }
            t if t == type_tag => {
                ensure!(kind.is_none(), "Duplicate wish type");
                kind = Some(input.read_uint32()?);
            }
            t if t == result_tag => {
                ensure!(results.len() < 10, "Oversized wish batch");
                let bytes = input.read_bytes()?;
                let mut reward = CodedInputStream::from_bytes(&bytes);
                let mut actual = None;
                let mut n = 0;
                while let Some(t) = reward.read_raw_tag_or_eof()? {
                    n += 1;
                    ensure!(n <= 128, "Too many reward fields");
                    if t == primary_tag {
                        ensure!(actual.is_none(), "Duplicate primary reward");
                        actual = Some(item(&reward.read_bytes()?)?);
                    } else {
                        protobuf::rt::skip_field_for_tag(t, &mut reward)?;
                    }
                }
                results.push(actual.context("Missing primary wish reward")?);
            }
            _ => protobuf::rt::skip_field_for_tag(tag, &mut input)?,
        }
    }
    if kind.is_none() && results.is_empty() {
        return Ok(None);
    } // failed request without a result
    ensure!(
        matches!(kind, Some(100 | 200 | 301 | 400 | 302 | 500)) && banner.is_some_and(|n| n > 0),
        "Unknown wish identity"
    );
    ensure!(
        matches!(count, Some(1 | 10)) && count == Some(results.len() as u32),
        "Wish result count mismatch"
    );
    Ok(Some(
        json!({"gacha_type":kind.unwrap().to_string(),"gacha_id":banner.unwrap().to_string(),"results":results}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use protobuf::CodedOutputStream;
    #[test]
    fn character_wish_73_preserves_the_primary_reward_and_checks_version() {
        // Banner 4073, pool 301, one reward. The card ID differs from the avatar ID.
        let bytes = [
            80, 233, 31, 96, 1, 120, 173, 2, 106, 9, 64, 1, 122, 5, 8, 181, 32, 16, 1,
        ];
        assert!(matches_response(true, 24736));
        assert!(!matches_response(false, 24736));
        assert!(!matches_response(true, 6373));
        assert!(matches_response(false, 6373));
        assert_eq!(
            parse(WISH_73, &bytes).unwrap().unwrap(),
            json!({"gacha_type":"301","gacha_id":"4073","results":[{"item_id":4149,"count":1}]})
        );
        assert!(parse(WISH_73, &bytes[..bytes.len() - 1]).is_err());
        let mut invalid = bytes;
        invalid[4] = 10;
        assert!(parse(WISH_73, &invalid).is_err());
        assert!(parse(WISH_73, &[]).unwrap().is_none());
    }
    #[test]
    fn single_and_ten_preserve_primary_order_and_ignore_bonus_rewards() {
        for count in [1, 10] {
            let mut bytes = Vec::new();
            {
                let mut out = CodedOutputStream::vec(&mut bytes);
                out.write_uint32(5, count).unwrap();
                out.write_uint32(12, 1000).unwrap();
                out.write_uint32(13, 200).unwrap();
                for n in 0..count {
                    let mut entry = Vec::new();
                    {
                        let mut reward = CodedOutputStream::vec(&mut entry);
                        let mut primary = Vec::new();
                        {
                            let mut p = CodedOutputStream::vec(&mut primary);
                            p.write_uint32(1, 15302 + n).unwrap();
                            p.write_uint32(2, 1).unwrap();
                            p.flush().unwrap();
                        }
                        reward.write_bytes(9, &primary).unwrap();
                        reward.write_bytes(7, &[8, 222, 1, 16, 15]).unwrap();
                        reward.flush().unwrap();
                    }
                    out.write_bytes(14, &entry).unwrap();
                }
                out.flush().unwrap();
            }
            let v = parse(6373, &bytes).unwrap().unwrap();
            assert_eq!(v["results"].as_array().unwrap().len(), count as usize);
            assert_eq!(v["results"][0]["item_id"], 15302);
            assert_eq!(v["gacha_type"], "200");
            let last = bytes.len() - 1;
            assert!(parse(6373, &bytes[..last]).is_err());
        }
        assert!(parse(6373, &[]).unwrap().is_none());
        assert!(parse(7608, &[]).unwrap().is_none());
    }
}
