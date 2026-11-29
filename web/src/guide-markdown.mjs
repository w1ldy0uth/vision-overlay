/**
 * Parse the headings, paragraphs, and flat lists used by the guide archive.
 * The title is supplied by the character card.
 * @param {string} source
 * @returns {({kind: "heading", level: number, text: string} |
 *   {kind: "paragraph", text: string} |
 *   {kind: "list", ordered: boolean, items: string[], section: string, subheading: string})[]}
 */
export function guideBlocks(source) {
  /** @type {ReturnType<typeof guideBlocks>} */
  const blocks = [];
  let previous;
  let section = "", subheading = "";
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^(# |<!-- updated:)/.test(line)) {
      previous = undefined;
      continue;
    }
    const heading = /^(#{2,4}) (.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (level <= 3) {
        section = heading[2];
        subheading = "";
      } else {
        subheading = heading[2];
      }
      blocks.push({kind: "heading", level, text: heading[2]});
      previous = undefined;
      continue;
    }
    const list = /^(?:(-)|(\d+)\.) (.+)$/.exec(line);
    if (list) {
      const ordered = Boolean(list[2]);
      if (previous?.kind !== "list" || previous.ordered !== ordered) {
        previous = {kind: "list", ordered, items: [], section, subheading};
        blocks.push(previous);
      }
      previous.items.push(list[3]);
      continue;
    }
    // Several guides wrap the last list entry across lines.
    const append = (/** @type {string} */ text) => text + (/^[.,:;!?]/.test(line) ? "" : " ") + line;
    if (previous?.kind === "list") {
      const last = previous.items.length - 1;
      previous.items[last] = append(previous.items[last]);
    } else if (previous?.kind === "paragraph") {
      previous.text = append(previous.text);
    } else {
      previous = {kind: "paragraph", text: line};
      blocks.push(previous);
    }
  }
  return blocks;
}

/** @param {string} text */
export function guideRecommendation(text) {
  const split = text.indexOf(" — ");
  return split < 0 ? null : {
    title: text.slice(0, split).replaceAll("**", ""),
    description: text.slice(split + 3),
  };
}

/** @param {string} name */
export function guideNameKey(name) {
  return name.toLowerCase().replaceAll("ё", "е").replace(/[^\p{L}\p{N}]/gu, "");
}

/** @param {string} title */
export function guideArtifactNames(title) {
  return title.split(/\s+(?:\+|или|or)\s+/).map(part => part
    .replace(/^\d+\s*(?:×|pc\s+|предмет\p{L}*\s+)/iu, "")
    .replace(/\s*(?:·\s*)?\d+\s+част\p{L}*$/u, "")
    .trim());
}
