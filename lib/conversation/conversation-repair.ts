export type ConversationRepairIntent = "repeat" | "clarify";

const repairLeads: Record<string, string> = { en: "Of course.", es: "Claro.", fr: "Bien sûr.", ja: "もちろんです。", zh: "当然可以。", sn: "Zvakanaka." };

function hasNarrativeContext(sentences: readonly string[]): boolean {
  return sentences.some(sentence => sentence.split(/\s+/).length >= 6
    && /\b(?:yesterday|last (?:week|month|year|time)|at the time|back then|(?:i|we|he|she|they) (?:asked|told|called|explained|agreed|decided|realized|noticed|went)|(?:my|the|a) (?:colleague|teammate|manager|teacher|friend|server|waiter|supplier|neighbor) (?:asked|told|called|explained|agreed|said))\b/i.test(sentence));
}

/** Detect a request addressed to Maya, rather than a story about asking someone else. */
export function conversationRepairIntent(response: string, localeTag = "en-US"): ConversationRepairIntent | null {
  const text = response.trim().replace(/[’‘]/g, "'");
  const language = localeTag.toLowerCase().split("-")[0];
  if (language === "en") {
    const sentences = text.split(/[.!?]+/).map(sentence => sentence.trim()).filter(Boolean);
    // A short statement can introduce a complete past experience. Read the
    // remaining response before treating that statement as a live request.
    const narrative = hasNarrativeContext(sentences);
    for (const sentence of sentences) {
      const direct = sentence.replace(/^(?:(?:sorry|please|maya|excuse me)[,\s]+)+/i, "");
      if (!narrative && (/^i (?:don't|do not|didn't|did not) (?:really )?understand$/i.test(direct) || /^(?:what|what do you mean)$/i.test(direct))) return "clarify";
      if (!narrative && /^i (?:didn't|did not|couldn't|could not) catch (?:that|it)$/i.test(direct)) return "repeat";
      if (/^(?:(?:can|could|would) you\s+(?:please\s+)?)?(?:repeat(?: (?:that|it|the question))?(?: again)?|say (?:that|it|the question) (?:again|more slowly)|speak (?:more )?slowly)(?:\s+please)?$/i.test(direct)) return "repeat";
      if (/^(?:can|could|would) you (?:please )?(?:repeat|say .* again|speak .*slowly)\b/i.test(direct)) return "repeat";
      if (/^(?:what do you mean|what does .+ mean|(?:can|could|would) you (?:please )?(?:explain|rephrase|say .+ (?:more simply|in a simpler way)|help me understand)|(?:i'm|i am) (?:not sure what you mean|confused by (?:your|the) question))\b/i.test(direct)) return "clarify";
      if (!/\b(?:i (?:asked|told) (?:her|him|them|the \w+)|(?:she|he|they) asked|at the time|back then|at (?:a|the) restaurant)\b/i.test(direct)
        && /\bi (?:don't|do not|didn't|did not) (?:really )?(?:understand|follow|catch) (?:your question|the question|what you (?:mean|said|are asking))\b/i.test(direct)) return "clarify";
    }
    if (/^(?:i (?:don't|do not) know|i'm not sure|i am not sure)(?: what to say)?[.!?]*$/i.test(text)) return "clarify";
    return null;
  }
  if (language === "es") {
    if (/^(?:perd[oó]n[, ]*|por favor[, ]*)?(?:[¿]?puedes? repetir|[¿]?podr[ií]as? repetir|repite (?:la pregunta|eso))/i.test(text)) return "repeat";
    if (/^(?:perd[oó]n[, ]*)?(?:no (?:entiendo|entend[ií]) (?:tu|la) pregunta|[¿]?qu[eé] (?:quieres decir|significa)|[¿]?puedes? explicar)/i.test(text)) return "clarify";
  }
  if (language === "fr") {
    if (/^(?:pardon[, ]*|s'il vous pla[iî]t[, ]*)?(?:pouvez-vous r[eé]p[eé]ter|r[eé]p[eé]tez)/i.test(text)) return "repeat";
    if (/^(?:pardon[, ]*)?(?:je ne comprends pas (?:votre|la) question|que voulez-vous dire|pouvez-vous expliquer)/i.test(text)) return "clarify";
  }
  if (language === "ja") {
    if (/^(?:すみません[、。]?)?(?:もう一度|もういちど).*(?:言って|話して|お願いします)/u.test(text)) return "repeat";
    if (/^(?:すみません[、。]?)?(?:質問が(?:よく)?わかりません|質問の意味|どういう意味)/u.test(text)) return "clarify";
  }
  if (language === "zh") {
    if (/^(?:对不起[，、]?)?(?:请再说一遍|可以再说一遍|能再说一遍)/u.test(text)) return "repeat";
    if (/^(?:对不起[，、]?)?(?:我不明白你的问题|我没听懂你的问题|你是什么意思)/u.test(text)) return "clarify";
  }
  if (language === "sn") {
    if (/^(?:pamusoroi[, ]*)?(?:dzokorora mubvunzo|ndapota dzokorora)/i.test(text)) return "repeat";
    if (/^(?:pamusoroi[, ]*)?(?:handinzwisisi mubvunzo|munorevei)/i.test(text)) return "clarify";
  }
  return null;
}

export function lastMeaningfulQuestion(turns: readonly { role: string; text: string }[]): string {
  const coachTurns = turns.filter(turn => turn.role === "coach").map(turn => {
    let question = turn.text.trim();
    let lead: string | undefined;
    do {
      lead = Object.values(repairLeads).find(candidate => question.toLocaleLowerCase().startsWith(candidate.toLocaleLowerCase()));
      if (lead) question = question.slice(lead.length).trimStart();
    } while (lead);
    return question;
  }).filter(Boolean);
  return coachTurns.reverse().find(prompt => !/(?:understand about|connected to|explore next about|matters most to you about|explain)\s+[“«「]/i.test(prompt))
    ?? "What do you enjoy doing in your free time?";
}

export function localizedRepairLead(localeTag: string): string {
  const language = localeTag.toLowerCase().split("-")[0];
  return Object.hasOwn(repairLeads, language) ? repairLeads[language] : repairLeads.en;
}

/** Compare questions, including ones prefixed by a previous clarification. */
export function normalizeConversationQuestion(text: string): string {
  let question = text.trim();
  let lead: string | undefined;
  do {
    lead = Object.values(repairLeads).find(candidate => question.toLocaleLowerCase().startsWith(candidate.toLocaleLowerCase()));
    if (lead) question = question.slice(lead.length).trimStart();
  } while (lead);
  return question.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function pickUnaskedQuestion(candidates: readonly string[], coachTurns: readonly string[]): string | undefined {
  const asked = coachTurns.map(normalizeConversationQuestion);
  return candidates.find(candidate => {
    const normalized = normalizeConversationQuestion(candidate);
    return normalized && !asked.some(previous => previous === normalized || previous.endsWith(` ${normalized}`));
  });
}
