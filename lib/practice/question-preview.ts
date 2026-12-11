export const questionPreviewInvitation = "You can try another question, or, whenever you feel ready, select Begin full conversation to start practicing with me.";

const prompts: Record<string, readonly string[]> = {
  en: [
    "Tell me about yourself.",
    "What do you like to do in your free time?",
    "Describe a place that is important to you.",
    "What plans do you have for this weekend?",
  ],
  es: [
    "Cuéntame sobre ti.",
    "¿Qué te gusta hacer en tu tiempo libre?",
    "Describe un lugar importante para ti. ¿Cómo es?",
    "¿Qué planes tienes para este fin de semana?",
  ],
  fr: [
    "Parlez-moi de vous.",
    "Qu’aimez-vous faire pendant votre temps libre ?",
    "Décrivez un lieu important pour vous. Comment est-il ?",
    "Quels sont vos projets pour ce week-end ?",
  ],
  ja: [
    "あなた自身について教えてください。",
    "自由な時間には何をするのが好きですか。",
    "あなたにとって大切な場所について教えてください。",
    "今週末は何をする予定ですか。",
  ],
  zh: [
    "请介绍一下你自己。",
    "你空闲时喜欢做什么？",
    "请描述一个对你很重要的地方。",
    "你这个周末有什么计划？",
  ],
  sn: [
    "Ndapota ndiudze nezvako.",
    "Chii chaunofarira kuita kana wakasununguka?",
    "Nditsanangurire imwe nzvimbo yakakosha kwauri.",
    "Une zvirongwa zvipi zvekupera kwevhiki?",
  ],
};

/** Preview attempts are zero-based and independent of any learner response or session. */
export function getQuestionPreviewPrompt(localeTag: string, attempt: number): string {
  const language = localeTag.trim().toLowerCase().split(/[-_]/)[0];
  const available = Object.hasOwn(prompts, language) ? prompts[language] : prompts.en;
  const safeAttempt = Number.isSafeInteger(attempt) && attempt >= 0 ? attempt : 0;
  return available[safeAttempt % available.length];
}
