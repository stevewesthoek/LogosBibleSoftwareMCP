import { decodeEntities } from "../utils/strip-markup.js";

/** A stored note's text, exactly, with what plain text cannot show. */
export interface NoteText {
  /** One entry per paragraph or list item. Empty paragraphs are kept. */
  paragraphs: string[];
  /** What the note holds besides plain paragraphs, such as "list" or "bold". */
  formatting: string[];
  /** False when something was found that this parser does not know. */
  complete: boolean;
}

const TAG = /<(\/?)([A-Za-z][\w.]*)((?:\s+[\w.:]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([\w.:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const STYLES: Record<string, string> = {
  FontBold: "bold", FontItalic: "italic", HasUnderline: "underline", HasStrikethrough: "strikethrough",
  FontColor: "color", BackgroundColor: "color", FontVariant: "superscript or subscript", FontCapitals: "capitals",
};

/**
 * Reads the text Logos stored for a note, without adding, joining or trimming
 * anything.
 *
 * @param content - The note's ContentRichText value.
 */
export function readRichText(content: string | null): NoteText {
  const paragraphs: string[] = [];
  const formatting = new Set<string>();
  let complete = true;
  let open: string | null = null;
  const close = () => {
    if (open !== null) paragraphs.push(open);
    open = null;
  };
  const source = content ?? "";
  let at = 0;
  while (at < source.length) {
    TAG.lastIndex = at;
    const tag = TAG.exec(source);
    if (!tag) {
      // Text outside a tag. Logos keeps text in attributes, so only space between tags is expected.
      const next = source.indexOf("<", at + 1);
      const loose = source.slice(at, next < 0 ? undefined : next);
      if (loose.trim()) {
        open = (open ?? "") + decodeEntities(loose);
        complete = false;
      }
      at += loose.length;
      continue;
    }
    at = TAG.lastIndex;
    const [, closing, name, rawAttributes, selfClosing] = tag;
    const attributes = Object.fromEntries([...rawAttributes.matchAll(ATTRIBUTE)].map((a) => [a[1], a[2] ?? a[3] ?? ""]));
    if (!closing && (name === "Run" || name === "Paragraph")) {
      for (const [key, value] of Object.entries(attributes)) {
        if (key in STYLES && !/^(false|normal|none)$/i.test(value)) formatting.add(STYLES[key]);
      }
    }
    switch (name) {
      case "Paragraph":
        close();
        if (!closing) open = "";
        if (selfClosing) close();
        break;
      case "Run":
        if (!closing) open = (open ?? "") + decodeEntities(attributes.Text ?? "");
        break;
      case "LineBreak":
        if (!closing) open = (open ?? "") + "\n";
        break;
      case "Reference":
        formatting.add("reference link");
        break;
      case "UriLink":
        formatting.add("web link");
        break;
      case "List":
      case "ListItem":
        formatting.add("list");
        break;
      default:
        formatting.add(name);
        complete = false;
    }
  }
  close();
  return { paragraphs, formatting: [...formatting].sort(), complete };
}
