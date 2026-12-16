"""Build bilingual badges from the pinned catalog's ExcelBinOutput and TextMap directories."""
import argparse
import json
from pathlib import Path


def build(excel, texts):
    def table(name):
        return json.loads((excel / f"{name}ExcelConfigData.json").read_text(encoding="utf-8-sig"))

    quests = {q["id"]: q for q in table("MainQuest")}
    # Some newer steps are missing from Quest. Verify the step encoding before deriving their parent.
    if any(q["mainId"] != q["subId"] // 100 for q in table("Quest")):
        raise ValueError("Quest numbering changed")
    commissions = {q["questId"] // 100 for q in table("DailyTask") if q.get("questId")}
    names = {}
    for language in ("RU", "EN"):
        names[language] = {}
        for file in sorted(texts.glob(f"TextMap*{language}*.json")):
            names[language].update(json.loads(file.read_text(encoding="utf-8-sig")))
        if not names[language]:
            raise ValueError(f"No {language} text map")

    tags = {}
    for a in table("Achievement"):
        row = {}
        if a.get("isShow") == "SHOWTYPE_HIDE":
            row["hidden"] = True
        cfg = a["triggerConfig"]
        trigger = cfg.get("triggerType", "")
        for parent in (True, False):
            prefix = "TRIGGER_FINISH_" + ("PARENT_" if parent else "") + "QUEST_"
            if trigger not in (prefix + "OR", prefix + "AND"):
                continue
            for value in cfg["paramList"][0].split(","):
                qid = int(value) if parent else int(value) // 100
                quest = quests.get(qid, {})
                kind = {"WQ": "world", "LQ": "story"}.get(quest.get("type"))
                if quest.get("type") == "IQ" and qid in commissions:
                    kind = "commission"
                if not quest.get("type") and (1000 <= quest.get("chapterId", 0) < 2000
                                             or quest.get("luaPath", "").startswith("Actor/Quest/AQ")):
                    kind = "archon"
                if not kind:
                    continue
                titles = row.setdefault(kind, [])
                key = str(quest.get("titleTextMapHash"))
                pair = [names[lang].get(key, "").strip() for lang in ("RU", "EN")]
                if all(pair) and not any("{" in s or "<" in s for s in pair) and pair not in titles:
                    titles.append(pair)
        if row:
            tags[a["id"]] = row
    return tags


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("excel", type=Path)
    parser.add_argument("texts", type=Path)
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[1] / "web/src/data/achievement-tags.json"
    data = build(args.excel, args.texts)
    lines = [f'  "{key}": ' + json.dumps(row, ensure_ascii=False) for key, row in sorted(data.items())]
    output.write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8", newline="\n")
