"""Generate the calculator reference from the same ExcelBinOutput revision as the catalog."""
import hashlib
import json
from pathlib import Path
import sys

repo = Path(__file__).resolve().parents[1]
source = json.loads((repo / "packaging/catalog/source.json").read_text(encoding="utf-8"))


def table(name):
    file = name + "ExcelConfigData.json"
    data = (Path(sys.argv[1]) / file).read_bytes()
    expected = source["source_files"].get("ExcelBinOutput/" + file)
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"{file} differs from pinned version")
    return json.loads(data)


def props(entry):
    return {p["propType"]: p["value"] for p in entry.get("addProps", []) if p.get("value")}


out = {"revision": source["revision"], "avatars": {}, "growth": {}, "promotions": {}, "sets": {}, "weapons": {}}
for a in table("Avatar"):
    if a.get("useType") != "AVATAR_FORMAL" or a["id"] >= 10000900 or a["id"] in (10000134, 10000135):
        continue
    curves = {p["type"]: p["growCurve"] for p in a["propGrowCurves"]}
    out["avatars"][a["id"]] = {
        "path": a["avatarPromoteId"],
        "initial": {"FIGHT_PROP_" + k: a[field] for k, field in (
            ("BASE_HP", "hpBase"), ("BASE_ATTACK", "attackBase"), ("BASE_DEFENSE", "defenseBase"),
            ("CRITICAL", "critical"), ("CRITICAL_HURT", "criticalHurt"), ("CHARGE_EFFICIENCY", "chargeEfficiency"))},
        "curves": curves,
    }
for row in table("AvatarCurve"):
    for curve in row["curveInfos"]:
        assert curve["arith"] == "ARITH_MULTI"
        out["growth"].setdefault(curve["type"], {})[row["level"]] = curve["value"]
for p in table("AvatarPromote"):
    out["promotions"].setdefault(p["avatarPromoteId"], {})[p.get("promoteLevel", 0)] = props(p)

effects = {(p["id"], p.get("level", 0)): props(p) for p in table("EquipAffix")}
for w in table("Weapon"):
    for key in filter(None, w.get("skillAffix", [])):
        for rank in range(1, 6):
            if bonus := effects.get((key, rank - 1)):
                target = out["weapons"].setdefault(w["id"], {}).setdefault(rank, {})
                for prop, value in bonus.items():
                    target[prop] = target.get(prop, 0) + value
# The pinned export contains technical variants of items above the set's
# maximum rarity. Only use sets that also have a place in the inventory.
sets = table("ReliquarySet")
rarities = {s["setId"]: s["CAOBKIEDHEG"] for s in sets if s.get("bagSortValue")}
if rarities.get(15001) != 5 or rarities.get(10007) != 4:
    raise ValueError("Check ReliquarySet maximum rarity field for this revision")
# Standard drop tiers and initial substats: https://keqingmains.com/misc/artifacts/
tiers = {3: (1, 2, 3), 4: (3, 4), 5: (4, 5)}
variants = out["artifactVariants"] = {}
rules = out["artifactRules"] = {}
for r in table("Reliquary"):
    sid = r.get("setId")
    rank = r["rankLevel"]
    initial = r.get("appendPropNum", 0)
    if sid not in rarities or rank not in tiers[rarities[sid]]:
        continue
    if r.get("appendPropDepotId") != rank * 100 + 1 or initial not in range(max(0, rank - 2), rank):
        continue
    rule = {"max": r["maxLevel"] - 1, "depot": r["appendPropDepotId"],
            "steps": [n - 1 for n in r["addPropLevels"] if n <= r["maxLevel"]]}
    assert rules.setdefault(rank, rule) == rule
    slot = variants.setdefault(sid, {}).setdefault(r["equipType"], {})
    starts = slot.setdefault(rank, {})
    assert initial not in starts
    starts[initial] = r["id"]
for s in sets:
    sid = s["setId"]
    if sid not in rarities:
        continue
    assert len(variants[sid]) == len(s["containsList"])
    for slot in variants[sid].values():
        for rank in tiers[rarities[sid]]:
            assert set(slot[rank]) == set(range(max(0, rank - 2), rank))
for s in sets:
    for level, count in enumerate(s.get("setNeedNum", [])):
        if count and (bonus := effects.get((s.get("equipAffixId"), level))):
            out["sets"].setdefault(s["setId"], {})[count] = bonus

destination = repo / "web/src/data/calculator.json"
destination.write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")
print({k: len(v) for k, v in out.items() if isinstance(v, dict)})
