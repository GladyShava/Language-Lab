import { findEnglishTopic, type EnglishTopic } from "./english-topics";
import { conversationRepairIntent, lastMeaningfulQuestion, pickUnaskedQuestion } from "./conversation-repair";
import type { AdaptiveRubricProfile, AdaptiveStage } from "./adaptive-rubric";
import type { InterviewStage } from "./time-plan";

export interface AdaptiveStageBehavior {
  sentenceComplexity: "short" | "moderate" | "connected" | "complex" | "layered";
  vocabularyRichness: "familiar" | "varied" | "contextual" | "precise" | "nuanced";
  followUpPressure: 1 | 2 | 3 | 4 | 5;
  ambiguity: 1 | 2 | 3 | 4 | 5;
  discourseMove: "describe" | "explain" | "justify" | "compare" | "negotiate";
}

export const adaptiveStageBehaviors: Record<AdaptiveStage, AdaptiveStageBehavior> = {
  Emerging: { sentenceComplexity: "short", vocabularyRichness: "familiar", followUpPressure: 1, ambiguity: 1, discourseMove: "describe" },
  Developing: { sentenceComplexity: "moderate", vocabularyRichness: "varied", followUpPressure: 2, ambiguity: 1, discourseMove: "explain" },
  Expanding: { sentenceComplexity: "connected", vocabularyRichness: "contextual", followUpPressure: 3, ambiguity: 2, discourseMove: "justify" },
  Confident: { sentenceComplexity: "complex", vocabularyRichness: "precise", followUpPressure: 4, ambiguity: 3, discourseMove: "compare" },
  Advanced: { sentenceComplexity: "layered", vocabularyRichness: "nuanced", followUpPressure: 5, ambiguity: 5, discourseMove: "negotiate" },
};

const promptTemplates: Record<AdaptiveStage, Record<InterviewStage, string>> = {
  Emerging: {
    warmup: "What do you like doing in your free time? Tell me one reason.",
    description: "Describe your hometown or an important place. What can people see there?",
    story: "Tell me about something memorable that happened. What happened first?",
    opinion: "Do you think technology helps students? Why?",
    role_play: "Imagine your luggage is missing at the airport. Tell me what happened and ask me for help.",
    wrap: "What are your plans for this weekend?",
  },
  Developing: {
    warmup: "What do you enjoy doing in your free time, and why do you enjoy it?",
    description: "Describe your hometown or another important place. What is it like, and why does it matter to you?",
    story: "Tell me about a memorable trip or event. What happened first, next and at the end?",
    opinion: "How has technology changed education? Explain one benefit or challenge.",
    role_play: "Imagine your luggage was lost at the airport. Explain the problem and ask the airline employee for help.",
    wrap: "To finish with something relaxed, what are your plans for this weekend?",
  },
  Expanding: {
    warmup: "Describe a recent time you enjoyed that activity. What made the experience meaningful?",
    description: "Describe your hometown or an important place, then explain how it has influenced you.",
    story: "Tell me about a memorable trip or event. Organize the story clearly and explain why it still matters to you.",
    opinion: "How has technology changed education? Explain your position and support it with a specific example.",
    role_play: "Your luggage is missing at the airport. Explain the situation, request a solution and respond to one possible delay.",
    wrap: "What is one plan you are looking forward to this weekend, and why?",
  },
  Confident: {
    warmup: "Compare this interest with another way you could spend your time. Why do you prioritize it?",
    description: "Compare your hometown with another place you know. Which differences have shaped your perspective most?",
    story: "Narrate a memorable event, then explain how your understanding of it changed afterward.",
    opinion: "Technology creates both access and new challenges in education. Which trade-off matters most, and how would you justify your position?",
    role_play: "Your luggage is missing and the airline cannot locate it. Negotiate a practical solution while explaining your immediate priorities.",
    wrap: "Looking ahead to the weekend, how will you balance what you need to do with what you would like to do?",
  },
  Advanced: {
    warmup: "People often say personal interests should also produce measurable value. How would you challenge or qualify that assumption?",
    description: "A place can preserve identity while still needing change. What should your hometown protect, and what should it reconsider?",
    story: "Reframe a memorable event from another person's perspective. How might their interpretation differ from yours, and why?",
    opinion: "If greater access to educational technology also deepens inequality, what principles should guide leaders when the evidence is incomplete?",
    role_play: "The airline offers a solution that is convenient for them but inadequate for you. Negotiate an alternative while acknowledging their constraints.",
    wrap: "What question from today's conversation would you want to explore more deeply next time?",
  },
};

export function createAdaptivePrompt(stage: InterviewStage, profile: AdaptiveRubricProfile): string {
  return promptTemplates[profile.currentStage][stage];
}

const normalizeQuestion = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function resolvedTopic(response: string, transcript: readonly { role: string; text: string }[]): EnglishTopic | null {
  const topic = findEnglishTopic(response);
  const previous = transcript.filter(turn => turn.role === "learner" && !conversationRepairIntent(turn.text)).slice(0, -1).reverse()
    .map(turn => findEnglishTopic(turn.text)).find((item): item is EnglishTopic => item !== null);
  const currentQuestionTopic = findEnglishTopic(lastMeaningfulQuestion(transcript));
  // A generic word in our own role-play (for example "student") must not replace
  // the learner's established subject. The coach question supplies missing context.
  const priorTopic = previous?.id === "family" && currentQuestionTopic && currentQuestionTopic.id !== "family"
    ? currentQuestionTopic : previous ?? currentQuestionTopic;
  const dependent = /^(?:it|that|this|they|yes|no|because|since|when)\b/i.test(response.trim());
  const familyDetail = /^my (?:grandmother|grandfather|mother|father|teacher|sister|brother|friend)\b.*\b(?:taught|showed|helped|helps|help|cuts|prepares|cooks)\b/i.test(response.trim());
  if (priorTopic && (dependent && !topic || familyDetail && (!topic || topic.id === "family"))) return priorTopic;
  return topic ?? priorTopic ?? null;
}

function answerStudentQuestion(response: string): string {
  if (!/\b(?:what do you think|how would you|do you think|what would you)\b[^?]*\?/i.test(response)) return "";
  if (/\b(team|teamwork|collaboration|different perspectives)\b/i.test(response)) return "To answer your question, clear roles and honest communication usually make collaboration stronger. ";
  if (/\b(technology|digital|online learning|ai)\b/i.test(response)) return "To answer your question, technology is most useful when access and human support grow together. ";
  if (/\b(city|community|neighbou?rhood|protect|growing)\b/i.test(response)) return "To answer your question, I would protect belonging and access while a community grows. ";
  return "";
}

const comfortableQuestions = [
  "What do you enjoy doing in your free time?",
  "What is a typical day like for you?",
  "What is something you would like to learn?",
  "What are you looking forward to this week?",
] as const;

function continuingQuestions(subject?: string): string[] {
  if (subject) return [
    `What is one detail about ${subject} that you would like me to picture clearly?`,
    `How does ${subject} fit into your everyday life?`,
    `What first drew your attention to ${subject}?`,
    `What have you learned through ${subject}?`,
    `How has your view of ${subject} changed over time?`,
    `What would you explain first to someone unfamiliar with ${subject}?`,
    `What is one small decision connected with ${subject}, and how do you make it?`,
    `What is something people might misunderstand about ${subject}?`,
    `What would you like to find out next about ${subject}?`,
    `How would you compare ${subject} now with your earliest experience of it?`,
    `What makes a good experience of ${subject} different from a difficult one?`,
    `What advice about ${subject} would you give, and what experience supports it?`,
    `If you could change one aspect of ${subject}, what would you choose?`,
    `What would you keep the same about ${subject}, and why?`,
    `Which part of ${subject} deserves more attention than it usually gets?`,
    `What would you ask someone whose experience of ${subject} differs from yours?`,
    `What would you like other people to understand better about ${subject}?`,
    `How might ${subject} be different for you in the future?`,
  ];
  return [
    "What is one detail from your answer that you would like to explain a little more?",
    "Can you give a real example of what you have just described?",
    "What part of that stands out to you most?",
    "How does what you have described fit into your everyday life?",
    "What would help someone unfamiliar with the subject understand it?",
    "Has your view of what you described changed over time?",
    "What would you like someone to ask you about this?",
    "What is one thing you would like to find out about this subject?",
    "How would you explain the same idea to someone with a different experience?",
    "What is one connection between this and something else that matters to you?",
    "What would you keep the same, and what would you change about what you described?",
    "What would you like to add before we choose the next part of the conversation?",
    "Which part of your answer would you like us to explore next?",
    "What is one question about this that you have not yet had a chance to answer?",
  ];
}

const topicTransitions = [
  "Which part of this subject would you like to take further?",
  "What question would you ask another person about this subject?",
  "Would you like to stay with this subject or introduce another interest?",
  "What would you like to tell me about the subject you have chosen?",
];

export function createConnectedAdaptivePrompt(
  stage: InterviewStage,
  profile: AdaptiveRubricProfile,
  latestResponse: string,
  transcript: readonly { role: string; text: string }[] = [],
): string {
  if (stage === "wrap") return createAdaptivePrompt(stage, profile);
  const coachTurns = transcript.filter(turn => turn.role === "coach").map(turn => turn.text);
  const pick = (questions: readonly string[]) => pickUnaskedQuestion(questions, coachTurns);
  const topic = resolvedTopic(latestResponse, transcript);
  if (!topic) {
    const introduction = /tell me about yourself|learn about you|details about you/i.test(lastMeaningfulQuestion(transcript));
    return pick([...(introduction ? comfortableQuestions : []), ...continuingQuestions(), ...topicTransitions])
      ?? "We have explored several sides of this subject. What would you like to carry into your next practice?";
  }

  const pressure = adaptiveStageBehaviors[profile.currentStage].followUpPressure;
  const alreadyDescribedExperience = /\b(?:last (?:week|month|year|time)|yesterday|ago|i (?:asked|changed|moved|ordered|realized|switched|visited|took|helped)|we (?:moved|agreed|used|planned))\b/i.test(latestResponse)
    && latestResponse.split(/\s+/).length >= 16;
  let move: keyof EnglishTopic["questions"] = stage === "warmup" ? "warmup"
    : stage === "opinion" ? "opinion" : stage === "role_play" ? "complication" : "experience";
  if (["description", "story"].includes(stage) && alreadyDescribedExperience && pressure >= 3) move = "complication";
  if (move === "complication" && pressure <= 2) move = "experience";

  const connected: string[] = [];
  if (topic.id === "photography" && /\b(?:light|dark|window)\b/i.test(latestResponse)) connected.push("How do you decide which light works best when taking photographs?");
  if (topic.id === "photography" && /\b(?:family|sister|brother|birthday)\b/i.test(latestResponse)) connected.push("What do you try to capture when photographing a family celebration?");
  if (topic.id === "cooking" && /\bgrandmother\b/i.test(latestResponse)) connected.push("What advice from your grandmother do you still use when you cook?");
  const candidates = [...connected, ...topic.questions[move], ...topic.questions.experience, ...topic.questions.complication, ...topic.questions.opinion, ...topic.questions.warmup];
  const bridges = [
    `What would you most like to explore next about ${topic.subject}?`,
    `Is there another side of ${topic.subject} that you would like to discuss?`,
    `What question about ${topic.subject} would you like us to explore together?`,
    ...continuingQuestions(topic.subject),
    ...topicTransitions,
  ];
  const nextTopic = "What would you like to talk about next?";
  const question = pick([...candidates, ...bridges, nextTopic])
    ?? "We have explored several sides of this subject. What would you like to carry into your next practice?";
  return `${answerStudentQuestion(latestResponse)}${question}`;
}

export function simplifyConversationQuestion(prompt: string, transcript: readonly { role: string; text: string }[] = []): string {
  if (/tell me about yourself|learn about you|details about you/i.test(prompt)) return comfortableQuestions[0];
  if (/free time|for fun|activity you enjoy/i.test(prompt)) {
    const simpler = ["What do you like doing for fun?", "Tell me about one activity you enjoy."];
    return simpler.find(question => normalizeQuestion(question) !== normalizeQuestion(prompt)) ?? simpler[0];
  }
  if (/free time/i.test(prompt)) return comfortableQuestions[0];
  const topic = findEnglishTopic(prompt)
    ?? transcript.filter(turn => turn.role === "learner" && !conversationRepairIntent(turn.text)).reverse()
      .map(turn => findEnglishTopic(turn.text)).find((item): item is EnglishTopic => item !== null);
  if (topic) return pickUnaskedQuestion([topic.clarification, `Tell me one thing about ${topic.subject}.`, ...topic.questions.warmup], transcript.filter(turn => turn.role === "coach").map(turn => turn.text)) ?? topic.clarification;
  return "Tell me one simple detail about what you have in mind.";
}

/** Invite a little more on the same subject without counting a short reply as developed. */
export function createGroundedExpansionPrompt(
  profile: AdaptiveRubricProfile,
  latestResponse: string,
  transcript: readonly { role: string; text: string }[],
): string | null {
  const topic = resolvedTopic(latestResponse, transcript);
  const latestTopic = findEnglishTopic(latestResponse);
  const currentQuestion = lastMeaningfulQuestion(transcript);
  const currentTopic = findEnglishTopic(currentQuestion);
  if (latestTopic && latestResponse.split(/\s+/).length >= 10 && latestTopic.id !== currentTopic?.id) {
    return createConnectedAdaptivePrompt("description", profile, latestResponse, transcript);
  }
  const pick = (questions: readonly string[]) => pickUnaskedQuestion(questions, transcript.filter(turn => turn.role === "coach").map(turn => turn.text));
  if (!latestTopic && /\b(?:experience|memorable event|what happened|recent time)\b/i.test(currentQuestion)) {
    return pick(["What do you remember most clearly about that experience?", "What happened next during that experience?", "How did you feel at the time?"])
      ?? pick(continuingQuestions()) ?? null;
  }
  if (!topic) return null;
  const connected = topic.id === "photography" && /\bbirds?\b/i.test(latestResponse)
    ? ["What do you look for when photographing birds?"] : [];
  return pick([...connected, topic.clarification, ...topic.questions.warmup,
    `What is one detail you would like to share about ${topic.subject}?`,
    `What do you find most interesting about ${topic.subject}?`,
    ...topic.questions.experience, ...continuingQuestions(topic.subject), ...topic.questions.opinion, ...topicTransitions,
  ]) ?? null;
}

export function adjustInterviewStage(stage: InterviewStage, coachingStage: AdaptiveStage): InterviewStage {
  if (stage === "wrap") return stage;
  if (coachingStage === "Emerging" && ["story", "opinion", "role_play"].includes(stage)) return "description";
  if (coachingStage === "Developing" && stage === "role_play") return "story";
  return stage;
}

export function createPersonalizedAdaptiveFollowUp(profile: AdaptiveRubricProfile, latestResponse: string, transcript: readonly { role: string; text: string }[] = []): string | null {
  return findEnglishTopic(latestResponse) ? createConnectedAdaptivePrompt("warmup", profile, latestResponse, transcript) : null;
}
