import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, rgb } from "pdf-lib";
import reportFontData from "../../public/fonts/dm-sans-report.ttf?inline";
import logoData from "../../public/icons/beyond-hello-192.png?inline";
import type { PracticeSnapshot } from "@/lib/practice/store";
import type { SavedRecording } from "@/lib/practice/recording-store";
import { createConversationFeedback } from "./conversation-feedback";
import { simpleReportDisclaimer } from "./simple-feedback";

interface PracticeReportInput {
  snapshot: PracticeSnapshot;
  languageName: string;
  recordings: readonly SavedRecording[];
  /** Loads public font bytes only; no transcript is sent to this loader. */
  loadAsset?: (path: string) => Promise<Uint8Array>;
}

const blue = rgb(0, 46 / 255, 95 / 255);
const gold = rgb(1, 198 / 255, 39 / 255);
const ink = rgb(28 / 255, 48 / 255, 68 / 255);
const muted = rgb(90 / 255, 107 / 255, 125 / 255);
const rule = rgb(0.85, 0.89, 0.92);
const paperBlue = rgb(0.96, 0.975, 0.99);
const paperGold = rgb(1, 0.977, 0.91);
const pageWidth = 595.28;
const pageHeight = 841.89;
const margin = 43;
const contentWidth = pageWidth - margin * 2;

function decodeAsset(dataUrl: string): Uint8Array {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), character => character.charCodeAt(0));
}

function cleanText(value: string): string {
  return value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\s+/gu, " ").trim();
}

/** Break at words where possible, or characters for CJK and long words. */
function wrapText(value: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of cleanText(value).split(/\s+/u).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
    if (line) lines.push(line);
    line = "";
    for (const character of Array.from(word)) {
      if (line && font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = ""; }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

interface TextBlock {
  text: string;
  size: number;
  font: PDFFont;
  color?: ReturnType<typeof rgb>;
  leading?: number;
  after?: number;
}

interface ReviewBlock {
  title: string;
  texts: TextBlock[];
  fill?: ReturnType<typeof rgb>;
  accent?: boolean;
}

function textHeight(text: TextBlock, width: number): number {
  return wrapText(text.text, text.font, text.size, width).length * (text.leading ?? text.size * 1.38) + (text.after ?? 5);
}

function blockHeight(block: ReviewBlock): number {
  const padding = block.fill ? 15 : 0;
  return 22 + block.texts.reduce((height, text) => height + textHeight(text, contentWidth - padding * 2), 0) + padding * 2;
}

function drawBlock(page: PDFPage, block: ReviewBlock, top: number, heading: PDFFont): number {
  const height = blockHeight(block);
  const padding = block.fill ? 15 : 0;
  if (block.fill) page.drawRectangle({ x: margin, y: top - height, width: contentWidth, height, color: block.fill });
  if (block.accent) page.drawRectangle({ x: margin, y: top - height, width: 3, height, color: gold });
  const x = margin + padding;
  let y = top - padding - 12;
  page.drawText(block.title, { x, y, size: 11.5, font: heading, color: blue });
  y -= 22;
  for (const text of block.texts) {
    for (const line of wrapText(text.text, text.font, text.size, contentWidth - padding * 2)) {
      page.drawText(line, { x, y, size: text.size, font: text.font, color: text.color ?? ink });
      y -= text.leading ?? text.size * 1.38;
    }
    y -= text.after ?? 5;
  }
  return top - height;
}

export async function createPracticeReport(input: PracticeReportInput): Promise<Uint8Array> {
  const feedback = createConversationFeedback(input.snapshot.turns, input.snapshot.localeTag);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(decodeAsset(reportFontData), { subset: true });
  const heading = await pdf.embedFont(StandardFonts.HelveticaBold);
  const metadataFont = await pdf.embedFont(StandardFonts.Helvetica);
  const logo = await pdf.embedPng(decodeAsset(logoData));
  const allText = cleanText(JSON.stringify(feedback) + input.languageName);
  const latinCharacters = new Set(regular.getCharacterSet());
  let body = regular;
  if (Array.from(allText).some(character => !latinCharacters.has(character.codePointAt(0)!)) && input.loadAsset) {
    // TrueType outlines avoid fontkit's corrupt CFF subsets. This public
    // derivative retains the existing OFL Noto font's complete glyph coverage.
    body = await pdf.embedFont(await input.loadAsset("/fonts/noto-cjk-report.ttf"), { subset: true });
  }
  const supported = new Set(body.getCharacterSet());
  let unsupportedCharacters = false;
  const display = (text: string): string => Array.from(cleanText(text)).map(character => {
    const keep = supported.has(character.codePointAt(0)!);
    if (!keep) unsupportedCharacters = true;
    return keep ? character : "[?]";
  }).join("");
  const bodyText = (text: string, options: Partial<TextBlock> = {}): TextBlock => ({ text: display(text), size: 10.5, font: body, ...options });
  const blocks: ReviewBlock[] = [];
  if (feedback.evidenceNote) blocks.push({ title: "About this review", texts: [bodyText(feedback.evidenceNote, { color: muted })] });
  if (feedback.strengths.length) blocks.push({
    title: "What worked",
    texts: feedback.strengths.flatMap(strength => {
      const example = feedback.improvedAnswer;
      const shownInExample = example && (example.original.includes(strength.quote) || example.revised.includes(strength.quote));
      return [bodyText(strength.text, { after: shownInExample ? 7 : 3 }), ...(shownInExample ? [] : [bodyText(`“${strength.quote}”`, { color: muted, after: 9 })])];
    }),
  });
  if (feedback.focus) {
    const quote = feedback.focus.quote;
    const isExample = quote && feedback.improvedAnswer?.original.includes(quote);
    blocks.push({ title: "One thing to develop", texts: [bodyText(feedback.focus.text), ...(quote && !isExample ? [bodyText(`“${quote}”`, { color: muted })] : [])] });
  }
  if (feedback.improvedAnswer) {
    const example = feedback.improvedAnswer;
    blocks.push({
      title: example.changed ? "Your answer, refined" : "An answer to build on",
      fill: paperBlue,
      texts: [
        ...(example.changed ? [bodyText("FROM YOUR ANSWER", { size: 7.5, color: muted, font: heading, after: 3 }), bodyText(`“${example.original}”`, { color: muted, after: 9 })] : []),
        bodyText(example.changed ? "TRY THIS VERSION" : "YOUR WORDS", { size: 7.5, color: blue, font: heading, after: 3 }),
        bodyText(`“${example.revised}”`, { size: 11, after: 7 }),
        bodyText(example.note, { size: 9, color: muted, after: 0 }),
      ],
    });
  }
  // The example already identifies the answer. Avoid printing the same excerpt
  // again in the task, while keeping quoted vocabulary targets such as "work".
  const nextTask = feedback.nextStep.replace(/"([^"\n]+)"/, (quoted, excerpt: string) => {
    const example = feedback.improvedAnswer;
    const isExcerpt = excerpt.trim().split(/\s+/u).length >= 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(excerpt) && excerpt.length >= 8;
    return example && isExcerpt
      && (example.original.includes(excerpt) || example.revised.includes(excerpt)) ? "the answer above" : quoted;
  });
  blocks.push({ title: "Your next practice", fill: paperGold, accent: true, texts: [bodyText(nextTask, { after: 0 })] });
  if (unsupportedCharacters) blocks.unshift({ title: "Transcript note", texts: [bodyText("Characters this PDF cannot display are marked [?]. See your transcript for their original spelling.", { size: 9, color: muted })] });

  pdf.setTitle("Beyond Hello - Your Conversation, Revisited");
  pdf.setAuthor("Beyond Hello");
  const page = pdf.addPage([pageWidth, pageHeight]);
  page.drawRectangle({ x: 0, y: pageHeight - 6, width: pageWidth, height: 6, color: gold });
  page.drawImage(logo, { x: margin, y: 778, width: 33, height: 33 });
  page.drawText("BEYOND HELLO", { x: margin + 44, y: 797, size: 10, font: heading, color: blue });
  page.drawText("An AI-Guided Conversation Studio.", { x: margin + 44, y: 782, size: 9, font: regular, color: muted });
  page.drawText("Your Conversation, Revisited", { x: margin, y: 743, size: 24, font: heading, color: blue });
  page.drawText("Personal feedback from this practice session", { x: margin, y: 724, size: 10, font: regular, color: muted });
  page.drawLine({ start: { x: margin, y: 708 }, end: { x: pageWidth - margin, y: 708 }, thickness: 1, color: rule });

  const startDate = input.snapshot.startedAt ?? input.snapshot.turns[0]?.occurredAt;
  const date = startDate && Number.isFinite(Date.parse(startDate)) ? new Date(startDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "Not recorded";
  const fields = [["PRACTICE LANGUAGE", display(input.languageName)], ["SESSION DATE", date], ["ANSWERS REVIEWED", String(feedback.answersReviewed)]];
  for (const [index, [label, value]] of fields.entries()) {
    const x = margin + index * (contentWidth / 3);
    page.drawText(label, { x, y: 687, size: 7.3, font: heading, color: muted });
    for (const [lineIndex, line] of wrapText(value, body, 10.5, contentWidth / 3 - 12).entries()) page.drawText(line, { x, y: 669 - lineIndex * 13, size: 10.5, font: body, color: blue });
  }
  const top = 637;
  const bottom = 88;
  let gap = 13;
  const totalHeight = () => blocks.reduce((height, block) => height + blockHeight(block), 0) + Math.max(0, blocks.length - 1) * gap;
  // Fit bounded excerpts onto one readable A4 page; never silently clip content.
  if (totalHeight() > top - bottom) {
    gap = 8;
    for (const block of blocks) for (const text of block.texts) { text.leading = text.size * 1.24; text.after = Math.min(text.after ?? 5, 4); }
  }
  if (totalHeight() > top - bottom) throw new Error("The practice review contains too much text for its single-page layout.");
  let y = top;
  for (const block of blocks) { y = drawBlock(page, block, y, heading) - gap; }
  page.drawLine({ start: { x: margin, y: 66 }, end: { x: pageWidth - margin, y: 66 }, thickness: 0.7, color: rule });
  for (const [index, line] of wrapText(simpleReportDisclaimer, metadataFont, 8, contentWidth - 25).entries()) page.drawText(line, { x: margin, y: 49 - index * 11, size: 8, font: metadataFont, color: muted });
  page.drawText("1 / 1", { x: pageWidth - margin - 21, y: 49, size: 7.5, font: metadataFont, color: muted });
  return pdf.save();
}
