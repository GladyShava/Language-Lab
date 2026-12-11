import { conversationRepairIntent, pickUnaskedQuestion } from "./conversation-repair";
import type { InterviewStage } from "./time-plan";

type History = readonly { role: string; text: string }[];

const subjects: Record<string, ReadonlyArray<readonly [RegExp, string]>> = {
  es: [[/cocin|comida|sopa|plato/i, "la cocina"], [/leer|lectura|libro|novela/i, "la lectura"], [/música|piano|guitarra/i, "la música"]],
  fr: [[/cuisin|repas|soupe|plat/i, "la cuisine"], [/lire|lecture|livre|roman/i, "la lecture"], [/musique|piano|guitare/i, "la musique"], [/sport|football|courir/i, "le sport"]],
  ja: [[/料理|作る|スープ|野菜/u, "料理"], [/読む|読書|本|小説/u, "読書"], [/音楽|ピアノ|ギター/u, "音楽"], [/運動|スポーツ|サッカー/u, "運動"]],
  zh: [[/做饭|烹饪|汤|蔬菜/u, "做饭"], [/读书|阅读|小说|看书/u, "阅读"], [/音乐|钢琴|吉他/u, "音乐"], [/运动|足球|跑步/u, "运动"]],
  sn: [[/kubika|chikafu|muto/i, "kubika"], [/kuverenga|mabhuku|nyaya pfupi/i, "kuverenga"], [/mimhanzi|gitare|piyano/i, "mimhanzi"], [/mitambo|nhabvu|kumhanya/i, "mitambo"]],
};

function subjectFor(locale: string, response: string, transcript: History): string | undefined {
  const learnerTexts = transcript.filter(turn => turn.role === "learner" && !conversationRepairIntent(turn.text, locale)).map(turn => turn.text);
  const previous = learnerTexts.at(-1) === response ? learnerTexts.slice(0, -1) : learnerTexts;
  const candidates = [response, ...previous.reverse()];
  for (const text of candidates) {
    const subject = subjects[locale.split("-")[0]]?.find(([match]) => match.test(text))?.[1];
    if (subject) return subject;
  }
  return undefined;
}

/** Keep brief answers in the conversation; choose a new grounded discourse move. */
export function createLocalizedGroundedPrompt(locale: string, response: string, stage: InterviewStage, _turn: number, transcript: History = []): string {
  const language = locale.split("-")[0];
  const subject = subjectFor(locale, response, transcript) ?? ({ fr: "ce sujet", ja: "そのこと", zh: "这件事", sn: "nyaya iyi", es: "este tema" }[language] ?? "este tema");
  const prompts: Record<string, string[]> = {
    es: [
      `¿Qué te interesa más de ${subject}?`, `¿Qué lugar ocupa ${subject} en tu vida cotidiana?`,
      `Cuéntame una experiencia relacionada con ${subject}. ¿Qué pasó?`, `¿Qué detalle de esa experiencia recuerdas mejor?`,
      `¿Cómo empezó tu interés por ${subject}?`, `¿Qué has aprendido sobre ${subject}?`,
      `¿Qué te gustaría aprender o mejorar sobre ${subject}?`, `¿Qué le explicarías primero a alguien que no conoce ${subject}?`,
      `¿Qué puede resultar difícil en relación con ${subject}?`, `¿Cómo ha cambiado tu manera de ver ${subject}?`,
      `¿Qué consejo sobre ${subject} darías a otra persona?`, `¿Qué te gustaría contarme ahora sobre ${subject}?`,
    ],
    fr: [
      `Qu'est-ce qui vous intéresse le plus dans ${subject} ?`, `Quelle place occupe ${subject} dans votre quotidien ?`,
      `Racontez-moi une expérience liée à ${subject}. Que s'est-il passé ?`, `Quel détail de cette expérience retenez-vous surtout ?`,
      `Comment votre intérêt pour ${subject} a-t-il commencé ?`, `Qu'avez-vous appris à propos de ${subject} ?`,
      `Que souhaiteriez-vous apprendre ou améliorer à propos de ${subject} ?`, `Que diriez-vous d'abord à quelqu'un qui découvre ${subject} ?`,
      `Qu'est-ce qui peut être difficile à propos de ${subject} ?`, `Votre façon de voir ${subject} a-t-elle changé ? Comment ?`,
      `Quel conseil donneriez-vous à quelqu'un qui s'intéresse à ${subject} ?`, `Que souhaiteriez-vous ajouter à propos de ${subject} ?`,
    ],
    ja: [
      `${subject}について、特に興味があるのはどのような点ですか。`, `${subject}は、普段の生活とどのように関わっていますか。`,
      `${subject}に関する経験を一つ話してください。何がありましたか。`, `その経験で、特に覚えていることは何ですか。`,
      `${subject}に興味を持ったきっかけは何ですか。`, `${subject}について、どのようなことを学びましたか。`,
      `${subject}について、これから学んでみたいことは何ですか。`, `${subject}を知らない人には、最初に何を説明しますか。`,
      `${subject}で難しいと感じることはありますか。`, `${subject}についての考え方は、以前と比べて変わりましたか。`,
      `${subject}に興味がある人に、どのような助言をしますか。`, `${subject}について、ほかに伝えたいことは何ですか。`,
    ],
    zh: [
      `关于${subject}，你最感兴趣的是什么？`, `${subject}在你的日常生活中占什么位置？`,
      `请讲一次和${subject}有关的经历。发生了什么？`, `那次经历中，你印象最深的细节是什么？`,
      `你是怎么开始对${subject}感兴趣的？`, `关于${subject}，你学到了什么？`,
      `关于${subject}，你还想学习或改进什么？`, `如果有人完全不了解${subject}，你会先解释什么？`,
      `关于${subject}，什么可能比较困难？`, `你对${subject}的看法和以前相比有什么变化？`,
      `对于想了解${subject}的人，你会给什么建议？`, `关于${subject}，你还想告诉我什么？`,
    ],
    sn: [
      `Chii chinonyanya kukufadza pa${subject}?`, `${subject} kune nzvimbo ipi muupenyu hwako hwezuva nezuva?`,
      `Ndiudze nezvechiitiko chine chokuita ne${subject}. Chii chakaitika?`, `Pachiitiko ichocho, chii chaunonyanya kuyeuka?`,
      `Kufarira kwako ${subject} kwakatanga sei?`, `Wadzidzei nezve${subject}?`,
      `Chii chaungada kudzidza kana kuvandudza pa${subject}?`, `Ungatanga nekutsanangura chii kumunhu asingazivi nezve${subject}?`,
      `Chii chingava chakaoma panyaya ye${subject}?`, `Maonero ako e${subject} akachinja sei kubva kare?`,
      `Ungapa zano ripi kumunhu anofarira ${subject}?`, `Chii chimwe chaungada kundiudza nezve${subject}?`,
    ],
  };
  const choices = prompts[language] ?? prompts.es;
  const wraps: Record<string, string[]> = {
    es: ["Para terminar, ¿qué te gustaría hacer esta semana?", "¿Qué te gustaría seguir practicando la próxima vez?"],
    fr: ["Pour terminer, qu'aimeriez-vous faire cette semaine ?", "Que souhaiteriez-vous continuer à pratiquer la prochaine fois ?"],
    ja: ["最後に、今週楽しみにしていることは何ですか。", "次は、どのようなことを練習したいですか。"],
    zh: ["最后，你这周有什么期待的事情？", "下次你还想继续练习什么？"],
    sn: ["Pakupedzisira, chii chauri kutarisira svondo rino?", "Chii chaungada kuramba uchidzidzira nguva inotevera?"],
  };
  const ordered = stage === "wrap" ? [...(wraps[language] ?? wraps.es), ...choices]
    : stage === "story" ? [...choices.slice(2, 4), ...choices]
    : ["opinion", "role_play"].includes(stage) ? [...choices.slice(8), ...choices] : choices;
  return pickUnaskedQuestion(ordered, transcript.filter(turn => turn.role === "coach").map(turn => turn.text))
    ?? (wraps[language] ?? wraps.es)[1];
}

/** Rephrase a clarification request; only an explicit repeat request echoes verbatim. */
export function simplifyLocalizedQuestion(locale: string, prompt: string, transcript: History): string {
  const language = locale.split("-")[0];
  const subject = subjectFor(locale, "", transcript);
  const why = /(?:por qu[eé]|pourquoi|理由|なぜ|どうして|为什么|原因|\bsei\b|\bnei\b)/i.test(prompt);
  const choices: Record<string, string[]> = {
    es: why ? ["¿Cuál es tu razón principal?", "¿Por qué piensas eso?"] : [subject ? `Cuéntame una cosa sobre ${subject}.` : "Cuéntame algo que te guste hacer.", "¿Puedes darme un ejemplo sencillo?"],
    fr: why ? ["Quelle est votre raison principale ?", "Pourquoi pensez-vous cela ?"] : [subject ? `Dites-moi une chose à propos de ${subject}.` : "Qu'aimez-vous faire ?", "Pouvez-vous donner un exemple simple ?"],
    ja: why ? ["一番の理由は何ですか。", "どうしてそう思いますか。"] : [subject ? `${subject}について、一つ教えてください。` : "好きなことを一つ教えてください。", "簡単な例を一つ話してください。"],
    zh: why ? ["你最主要的原因是什么？", "你为什么这样想？"] : [subject ? `请说一件关于${subject}的事。` : "请说一件你喜欢做的事。", "你能举一个简单的例子吗？"],
    sn: why ? ["Chikonzero chako chikuru ndechipi?", "Sei uchifunga kudaro?"] : [subject ? `Ndiudze chinhu chimwe nezve${subject}.` : "Ndiudze chinhu chimwe chaunofarira kuita.", "Ungandipa muenzaniso uri nyore here?"],
  };
  const candidates = choices[language] ?? choices.es;
  return pickUnaskedQuestion(candidates, transcript.filter(turn => turn.role === "coach").map(turn => turn.text)) ?? candidates[0];
}
