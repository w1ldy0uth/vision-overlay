"""Keep both public documentation trees navigable in a clean checkout."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]


class DocumentationTests(unittest.TestCase):
    def test_language_pairs_and_relative_links(self):
        pages = list(ROOT.glob("*.md"))
        for directory in ("guides", "contracts", "packaging", "vendor"):
            pages.extend((ROOT / directory).rglob("*.md"))
        for page in pages:
            if "license-overrides" in page.parts or "target" in page.parts:
                continue  # Immutable upstream notices and local build artifacts.
            with self.subTest(page=page.relative_to(ROOT)):
                en = page.name.removesuffix(".md").removesuffix(".ru") + ".md"
                ru = en[:-3] + ".ru.md"
                text = page.read_text(encoding="utf-8-sig")
                switch = text.splitlines()[0]
                for label, name in (("English", en), ("Русский", ru)):
                    self.assertTrue(page.with_name(name).is_file(), name)
                    link = re.search(r"\[" + label + r"\]\(([^)]+)\)", switch)
                    self.assertIsNotNone(link)
                    self.assertEqual(link[1].split("/")[-1], name)
                for target in re.findall(r"\]\(([^)#]+)", text):
                    if "://" not in target:
                        self.assertTrue((page.parent / target).is_file(), target)
                if page.name == en:
                    self.assertNotRegex(text.partition("\n")[2], "[А-Яа-яЁё]")
