import { conversationRepairIntent } from "../conversation/conversation-repair";
import type { ConversationTurn } from "../conversation/types";

export interface ConversationFeedback {
  answersReviewed: number;
  evidenceNote?: string;
  strengths: Array<{ text: string; quote: string }>;
  focus?: { text: string; quote?: string };
  improvedAnswer?: { original: string; revised: string; changed: boolean; note: string };
  nextStep: string;
}

interface MarkerSet {
  reason: RegExp;
  example: RegExp;
  sequence: RegExp;
  preference: RegExp;
  repair: RegExp;
}

const markers: Record<string, MarkerSet> = {
  en: {
    reason: /\b(?:because|one reason|the reason|as a result)\b/i,
    example: /\b(?:for example|for instance|such as)\b/i,
    sequence: /\b(?:yesterday|last (?:week|month|year)|first(?=,|\s+(?:I|we|he|she|they)\b)|after that|finally)\b/i,
    preference: /\bI (?:like|enjoy|prefer|love)\b/i,
    repair: /\b(?:in other words|what I mean is|another way to say it)\b/i,
  },
  es: {
    reason: /\b(?:porque|la raz[oó]n|por eso|ya que)\b/i,
    example: /\b(?:por ejemplo|tales como)\b/i,
    sequence: /\b(?:ayer|la semana pasada|primero|despu[eé]s|finalmente)\b/i,
    preference: /\b(?:me gusta[n]?|me encanta[n]?|prefiero)\b/i,
    repair: /\b(?:en otras palabras|lo que quiero decir|es decir)\b/i,
  },
  fr: {
    reason: /\b(?:parce que|car|la raison|c'est pourquoi)\b/i,
    example: /\b(?:par exemple|notamment)\b/i,
    sequence: /\b(?:hier|d'abord|ensuite|finalement)\b/i,
    preference: /\b(?:j'aime|je pr[eé]f[eè]re|j'adore)\b/i,
    repair: /\b(?:autrement dit|en d'autres termes)\b/i,
  },
  ja: {
    reason: /(?:なぜなら|ので|だから)/u,
    example: /(?:例えば|たとえば)/u,
    sequence: /(?:昨日|まず|次に|最後に)/u,
    preference: /(?:好き|楽しんで)/u,
    repair: /(?:つまり|言い換えると)/u,
  },
  zh: {
    reason: /(?:因为|所以|原因是)/u,
    example: /(?:例如|比如)/u,
    sequence: /(?:昨天|首先|然后|最后)/u,
    preference: /(?:喜欢|更愿意)/u,
    repair: /(?:换句话说|我的意思是)/u,
  },
  sn: {
    reason: /\b(?:nekuti|nokuti|chikonzero)\b/i,
    example: /\bsemuenzaniso\b/i,
    sequence: /\b(?:nezuro|kutanga|pakupedzisira)\b/i,
    preference: /\b(?:ndinofarira|ndinoda)\b/i,
    repair: /\bnemamwe mashoko\b/i,
  },
};

const unavailable = /^\s*\[(?:spoken response recorded|transcript(?:ion)? (?:unavailable|not available)|no (?:transcript|speech))/i;

function units(text: string, language: string): number {
  return /^(?:ja|zh)$/.test(language)
    ? (text.match(/[\p{L}\p{N}]/gu) ?? []).length
    : (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []).length;
}

function sentences(text: string, localeTag: string): string[] {
  // Segmenter preserves abbreviations, decimal numbers, and CJK punctuation.
  try {
    return [...new Intl.Segmenter(localeTag, { granularity: "sentence" }).segment(text)]
      .map(item => item.segment.trim()).filter(Boolean);
  } catch {
    return [text.trim()].filter(Boolean);
  }
}

/** A verbatim, bounded excerpt; cutting a long sentence never invents its ending. */
function excerpt(text: string, limit: number, localeTag: string): string {
  if (text.length <= limit) return text.trim();
  const parts = sentences(text, localeTag);
  let result = "";
  let cursor = 0;
  for (const part of parts) {
    const start = result ? text.indexOf(result) : text.indexOf(part, cursor);
    const end = text.indexOf(part, cursor) + part.length;
    const candidate = text.slice(start, end);
    if (candidate.length > limit) break;
    result = candidate;
    cursor = end;
  }
  if (result) return result.trim();
  // Long unpunctuated speech is explicitly labelled as an excerpt in the PDF.
  const clipped = text.slice(0, limit);
  const space = clipped.lastIndexOf(" ");
  return clipped.slice(0, space > limit * 0.6 ? space : limit).trim();
}

function quoteAt(text: string, match: RegExp, localeTag: string): string {
  const found = text.match(match);
  if (!found || found.index === undefined) return excerpt(text, 100, localeTag);
  const sentence = sentences(text, localeTag).find(part => part.includes(found[0]));
  if (sentence && sentence.length <= 100) return sentence;
  let start = Math.max(0, found.index - 35);
  let end = Math.min(text.length, start + 100);
  if (start && /[\p{L}\p{N}]/u.test(text[start - 1]) && /[\p{L}\p{N}]/u.test(text[start])) {
    const boundary = text.indexOf(" ", start);
    if (boundary >= 0 && boundary < found.index) start = boundary + 1;
  }
  if (end < text.length && text[end] !== " ") {
    const boundary = text.lastIndexOf(" ", end);
    if (boundary > found.index + found[0].length) end = boundary;
  }
  return text.slice(start, end).trim();
}

/** Polish presentation only. Every factual clause remains the learner's own. */
function removeSocialOpening(text: string, language: string): string {
  let result = text;
  let previous: string;
  do {
    previous = result;
    if (language === "en") result = result.replace(/^(?:hi|hello|hey)(?:[, ]+Maya)?[.!]\s*/i, "")
      .replace(/^thank you(?:[, ]+Maya)?(?: for (?:(?:interviewing|speaking with|talking with) me(?: today)?|your question|asking(?: me)?))?[.!]\s*/i, "")
      .replace(/^(?:(?:(?:um+|uh+|erm+)\s*[,!.]|well\s*,)\s*)+/i, "");
    if (language === "es") result = result.replace(/^hola(?:[, ]+Maya)?[.!]\s*/i, "")
      .replace(/^gracias(?:[, ]+Maya)?(?: por (?:entrevistarme|hablar conmigo)(?: hoy)?)?[.!]\s*/i, "")
      .replace(/^(?:(?:eh+|em+|bueno)\s*,\s*)+/i, "");
  } while (result !== previous);
  return result;
}

function answerExcerpt(text: string, limit: number, localeTag: string, language: string): string {
  const bounded = excerpt(text, limit, localeTag);
  // A short greeting must not win merely because the following substantive
  // sentence is longer than the PDF excerpt limit.
  return units(removeSocialOpening(bounded, language), language) >= 2
    ? bounded
    : excerpt(removeSocialOpening(text.trim(), language), limit, localeTag);
}

function refineAnswer(original: string, language: string, addTerminalPunctuation = true): { revised: string; changed: boolean } {
  // Other languages retain their exact source wording, including CJK spacing.
  if (language !== "en" && language !== "es") return { revised: original.trim(), changed: false };
  let revised = original.trim().replace(/\s+/g, " ");
  if (language === "en") {
    // These are standalone social greetings, never a clause containing a fact.
    revised = removeSocialOpening(revised, language).replace(/\bi\b/g, "I");
    // Joining identical predicates changes sentence structure, not the facts.
    const repeated = /^I (like|enjoy|love|am|have|study) (.+?)\. I \1 ([^.!?]+)[.!]?$/i.exec(revised);
    if (repeated && revised.length < 240 && !/\b(?:not|no|never|none|neither|only|hardly|scarcely)\b|n't/i.test(revised)) {
      // Keep the complete subject and predicate: elision can change the scope
      // of a quoted phrase or a complex object ("I like when people say...").
      revised = `I ${repeated[1]} ${repeated[2]}, and I ${repeated[1]} ${repeated[3]}.`;
    }
  } else if (language === "es") {
    revised = removeSocialOpening(revised, language);
    const repeated = /^(Me gusta|Me encanta|Yo soy|Yo tengo) (.+?)\. \1 ([^.!?]+)[.!]?$/i.exec(revised);
    if (repeated && revised.length < 240 && !/\b(?:no|nunca|nada|nadie|ningun[oa]?|solo|solamente|sin)\b/i.test(revised)) revised = `${repeated[1]} ${repeated[2]} y ${repeated[1].toLocaleLowerCase()} ${repeated[3]}.`;
  }
  if (!revised) revised = original.trim();
  // Repeated sentences can describe repeated actions. Keep them rather than
  // assuming the transcriber duplicated the learner's words.
  if (addTerminalPunctuation && revised && !/[.!?。！？…]["'”’」』]?$/u.test(revised)) revised += ".";
  return { revised, changed: revised !== original.trim() };
}

const contentStopWords = new Set("a an and are as at be because but by for from had has have i in is it its me my of on or that the their them there they this to was we were with you your un una el la los las de del en es mi mis me que y yo por para con no not don't do does did am soy tengo gusta".split(" "));

function repeatedWord(text: string): string | undefined {
  const words = text.match(/[\p{L}]+(?:['’][\p{L}]+)?/gu) ?? [];
  const counts = new Map<string, number>();
  for (const word of words) {
    const key = word.toLocaleLowerCase();
    if (key.length < 4 || contentStopWords.has(key)) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].find(([, count]) => count >= 3)?.[0];
}

function supportedMarker(text: string, key: keyof MarkerSet, set: MarkerSet, language: string): boolean {
  const match = text.match(set[key]);
  if (!match) return false;
  const before = text.slice(0, match.index);
  const after = text.slice((match.index ?? 0) + match[0].length);
  if (key === "reason") {
    // Mentioning the *word* "because" is not evidence of giving a reason.
    if (/\b(?:word|phrase|connector|conjunction|expression|palabra|frase|conector)\b/i.test(before.slice(-100))) return false;
    return units(before, language) >= 2 && units(after, language) >= 2;
  }
  if (key === "preference") return units(after, language) >= 1 || /^(?:ja|zh)$/.test(language) && units(before, language) >= 2;
  if (key === "example" || key === "repair") return units(after, language) >= 2;
  return true;
}

export function createConversationFeedback(turns: readonly ConversationTurn[], localeTag = "en-US"): ConversationFeedback {
  const language = localeTag.toLowerCase().split(/[-_]/)[0];
  const set = markers[language];
  const learnerTurns = turns.filter(turn => turn.role === "learner");
  const answers = learnerTurns.filter(turn => turn.text.trim()
    && !unavailable.test(turn.text)
    && !conversationRepairIntent(turn.text, localeTag)
    && units(removeSocialOpening(turn.text.trim(), language), language) >= 2);
  if (!answers.length) {
    return {
      answersReviewed: 0,
      evidenceNote: "There is not enough usable answer text for specific feedback. Requests to repeat or explain a question are not counted as answers.",
      strengths: [],
      nextStep: "Try one question again, give a short answer, and check that your words appear in the transcript before downloading your review.",
    };
  }

  const strengths: ConversationFeedback["strengths"] = [];
  const observations: Array<[keyof MarkerSet, string]> = [
    ["reason", "You linked a point to a reason or result."],
    ["example", "You introduced an example to make your meaning more concrete."],
    ["sequence", "You used a time or sequence marker to orient the listener."],
    ["repair", "You used a phrase to explain your meaning in another way."],
    ["preference", "You stated a personal preference explicitly."],
  ];
  if (set) {
    for (const [key, text] of observations) {
      const answer = answers.find(turn => supportedMarker(turn.text, key, set, language));
      if (!answer) continue;
      const quote = quoteAt(answer.text, set[key], localeTag);
      // Reason + example in one short sentence should not become two compliments.
      if (strengths.some(item => item.quote.includes(quote) || quote.includes(item.quote))) continue;
      strengths.push({ text, quote });
      if (strengths.length === 2) break;
    }
  }

  const shortLimit = /^(?:ja|zh)$/.test(language) ? 25 : 12;
  const candidate = answers.find(turn => {
    const source = answerExcerpt(turn.text, 360, localeTag, language);
    const refined = refineAnswer(source, language, source.length === turn.text.trim().length);
    return refined.changed && refined.revised.replace(/[\s\p{P}]/gu, "").toLocaleLowerCase() !== source.replace(/[\s\p{P}]/gu, "").toLocaleLowerCase();
  }) ?? answers.find(turn => units(turn.text, language) < shortLimit)
    ?? answers.find(turn => repeatedWord(turn.text))
    ?? answers.find(turn => set && supportedMarker(turn.text, "reason", set, language) && !supportedMarker(turn.text, "example", set, language))
    ?? answers.find(turn => refineAnswer(answerExcerpt(turn.text, 360, localeTag, language), language).changed)
    ?? answers[0];
  const original = answerExcerpt(candidate.text, 360, localeTag, language);
  const excerpted = candidate.text.trim().length > original.length;
  const polished = refineAnswer(original, language, !excerpted);
  const anchor = excerpt(removeSocialOpening(candidate.text.trim(), language), 70, localeTag);
  const hasReason = !!set && supportedMarker(candidate.text, "reason", set, language);
  const hasExample = !!set && supportedMarker(candidate.text, "example", set, language);
  const prompt = turns.slice(0, turns.indexOf(candidate)).reverse().find(turn => turn.role === "coach")?.text ?? "";
  const preferenceOrOpinion = !!set && supportedMarker(candidate.text, "preference", set, language)
    || /\b(?:why|how come|what makes|what do you think|your opinion|por qu[eé]|qu[eé] opinas|qu[eé] piensas|tu opini[oó]n)\b/i.test(prompt);
  const introductory = /(?:tell me about yourself|introduce yourself|cu[eé]ntame sobre ti|h[aá]blame de ti|pres[eé]ntate)/i.test(prompt);
  const affirmativeDetails = sentences(candidate.text, localeTag).filter(part => !/\b(?:no|not|never|none|don't|didn't|wasn't|isn't|want|hope|wish|quiero|quisiera|nunca|sin)\b/i.test(part));
  const workMentioned = affirmativeDetails.some(part => /\b(?:I work|I am working|I'm working|my job|my work|I am (?:an? )?(?:engineer|teacher|nurse|accountant)|I work in manufacturing|trabajo (?:en|como)|soy (?:ingenier[oa]|profesor[ae]?|enfermer[oa]))\b/i.test(part));
  const studyMentioned = affirmativeDetails.some(part => /\b(?:I study|I am studying|I'm studying|I am a student|I'm a student|my studies|estudio|estudiando|soy estudiante)\b/i.test(part));
  const repeated = repeatedWord(candidate.text);
  let focus: ConversationFeedback["focus"];
  let nextStep: string;
  if (units(candidate.text, language) < shortLimit) {
    focus = { text: hasReason ? "This short answer gives a reason; a concrete detail would help the listener picture it." : "This answer states a main point but gives little supporting detail.", quote: original };
    nextStep = hasReason ? `Build on "${anchor}" with one real example from your experience.`
      : preferenceOrOpinion ? `Extend "${anchor}" with one true reason for your answer.`
      : workMentioned || studyMentioned ? `Describe one typical activity from the ${workMentioned ? "work" : "studies"} you mentioned in this answer.`
      : introductory ? "Add one detail about an activity you enjoy, beyond the introduction in your answer."
      : `Return to "${anchor}" and add one concrete detail about the point you mentioned.`;
  } else if (repeated) {
    focus = { text: `The word "${repeated}" appears at least three times in this answer. Check where a more precise expression would make your meaning clearer.`, quote: quoteAt(candidate.text, new RegExp(`\\b${repeated}\\b`, "i"), localeTag) };
    nextStep = `Revisit this answer and replace one repeated use of "${repeated}" with a precise expression that preserves your meaning.`;
  } else if (hasReason && !hasExample) {
    focus = { text: "You have given a reason; one specific incident would develop that point further.", quote: quoteAt(candidate.text, set!.reason, localeTag) };
    nextStep = `Return to "${anchor}" and add one real example that supports your reason.`;
  } else if (!hasReason && preferenceOrOpinion) {
    focus = { text: "Make the explanation more complete by stating why this point matters to you.", quote: original };
    nextStep = `Use "${anchor}" as your starting point and add one true reason, in your own words.`;
  } else {
    focus = { text: "Develop one detail from this answer so the listener can understand it more fully.", quote: original };
    nextStep = workMentioned || studyMentioned ? `Describe one typical activity from the ${workMentioned ? "work" : "studies"} you mentioned in this answer.`
      : introductory ? "Add one detail about an activity you enjoy, beyond the introduction in your answer."
      : `Choose one detail from "${anchor}" and explain it in one additional sentence, using only your own experience.`;
  }
  const limited = answers.length < 3 || answers.reduce((total, turn) => total + units(turn.text, language), 0) < 35;
  const omitted = learnerTurns.some(turn => unavailable.test(turn.text));
  return {
    answersReviewed: answers.length,
    ...(limited || omitted ? { evidenceNote: omitted
      ? "Some recorded responses have no usable transcript. This review covers only the answer text available."
      : "This was a brief exchange. These observations apply only to the answers captured here." } : {}),
    strengths,
    focus,
    improvedAnswer: {
      original,
      revised: polished.revised,
      changed: polished.changed,
      note: polished.changed
        ? `${excerpted ? "Excerpt from a longer answer. " : ""}Wording polished from your transcript. Any extra reason or example should come from you.`
        : `${excerpted ? "Excerpt from a longer answer. " : ""}Your original wording is kept here. Build on it with the practice task below.`,
    },
    nextStep,
  };
}
