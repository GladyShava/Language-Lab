import type { ConversationContext, ConversationProvider } from "./types";
import { adjustInterviewStage, createAdaptivePrompt, createConnectedAdaptivePrompt, createGroundedExpansionPrompt, createPersonalizedAdaptiveFollowUp, simplifyConversationQuestion } from "./adaptive-prompts";
import { evaluateAdaptiveConversation } from "./adaptive-rubric";
import { assessResponse, countAnsweredResponses, createRepairResponse } from "./response-assessment";
import { getLocalizedInterviewScript } from "./interview-scripts";
import { createLocalizedGroundedPrompt, simplifyLocalizedQuestion } from "./localized-grounding";
import { createSpanishFollowUp } from "./spanish-prompts";
import { selectInterviewStage, type InterviewStage } from "./time-plan";
import { analyzeResponseLanguageUse, createTargetLanguageRedirect } from "./target-language";
import { conversationRepairIntent, lastMeaningfulQuestion, localizedRepairLead } from "./conversation-repair";

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
const transcriptUnavailable = (text: string) => text.startsWith("[Spoken response recorded");
const responseUnits = (text: string, localeTag: string) => {
  if (/^(ja|zh)/i.test(localeTag)) return (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
  return countWords(text);
};

const normalizePrompt = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const alternatePrompts: Record<InterviewStage, readonly string[]> = {
  warmup: [
    "Walk me through a typical day in your life. Which part of it do you enjoy most?",
    "Tell me about someone who has influenced you. What did you learn from that person?",
  ],
  description: [
    "Describe a place where you feel comfortable. What makes the atmosphere there distinctive?",
    "Describe a person you work or study with and explain what makes that person memorable.",
  ],
  story: [
    "Tell me about a time when a plan changed unexpectedly. What happened, and how did you respond?",
    "Describe a recent challenge from beginning to end. What did the experience teach you?",
  ],
  opinion: [
    "Some people learn best alone, while others prefer a group. Which approach do you prefer, and why?",
    "What is one change that would improve your community? Explain who would benefit and why.",
  ],
  role_play: [
    "Imagine a hotel cannot find your reservation. Explain the problem to me and ask for a practical solution.",
    "Imagine you need to change an important appointment at short notice. Explain the situation and negotiate a new time with me.",
  ],
  wrap: [
    "Before we finish, what is one thing you are looking forward to this week?",
    "To end on an easy question, how would you like to spend your next free day?",
  ],
};

function chooseUnaskedPrompt(candidates: readonly (string | null | undefined)[], coachTurns: readonly string[]): string {
  const asked = new Set(coachTurns.map(normalizePrompt));
  return candidates.find((candidate): candidate is string => Boolean(candidate && !asked.has(normalizePrompt(candidate))))
    ?? candidates.find((candidate): candidate is string => Boolean(candidate))
    ?? "What would you like to explore further?";
}

export class MockConversationProvider implements ConversationProvider {
  readonly name = "adaptive-opi-practice-v2";
  async createOpeningTurn(context: Omit<ConversationContext, "turns"> & { participantName?: string }): Promise<string> {
    const name = context.participantName?.trim() || "there";
    const localized = getLocalizedInterviewScript(context.languagePackId);
    if (localized) return localized.opening(name);
    return `Hi ${name}, my name is Maya. I will be your interviewer today. To begin, tell me about yourself.`;
  }

  async createFollowUp(context: ConversationContext): Promise<string> {
    const allLearnerTurns = context.turns.filter((turn) => turn.role === "learner");
    const latest = allLearnerTurns.at(-1)?.text.trim() ?? "";
    const repairIntent = conversationRepairIntent(latest, context.localeTag);
    if (repairIntent) {
      const question = lastMeaningfulQuestion(context.turns);
      const clarified = repairIntent === "clarify"
        ? /^en(?:-|$)/i.test(context.localeTag) ? simplifyConversationQuestion(question, context.turns)
          : simplifyLocalizedQuestion(context.localeTag, question, context.turns)
        : question;
      return `${localizedRepairLead(context.localeTag)} ${clarified}`;
    }
    const learnerTurns = allLearnerTurns.filter(turn => !conversationRepairIntent(turn.text, context.localeTag));
    const localized = getLocalizedInterviewScript(context.languagePackId);
    if (localized) {
      if (!latest) return localized.noSpeech;
      if (transcriptUnavailable(latest)) {
        return localized.noSpeech;
      }
      const latestLanguageUse = analyzeResponseLanguageUse(latest, context.localeTag);
      if (latestLanguageUse.status === "mixed_language") return createTargetLanguageRedirect(context.localeTag, latestLanguageUse.englishWords);
      if (/^es(?:-|$)/i.test(context.localeTag)) {
        const answeredCount = learnerTurns.filter(turn => !transcriptUnavailable(turn.text) && /\p{L}/u.test(turn.text)).length;
        const profile = evaluateAdaptiveConversation(context.turns, context.localeTag);
        const stage = adjustInterviewStage(selectInterviewStage(context.timing, answeredCount), profile.currentStage);
        return createSpanishFollowUp(context.turns, stage);
      }
      const answeredCount = learnerTurns.filter((turn) => !transcriptUnavailable(turn.text) && analyzeResponseLanguageUse(turn.text, context.localeTag).status !== "mixed_language" && responseUnits(turn.text, context.localeTag) >= 6).length;
      const profile = evaluateAdaptiveConversation(context.turns, context.localeTag);
      const stage = adjustInterviewStage(selectInterviewStage(context.timing, answeredCount), profile.currentStage);
      return createLocalizedGroundedPrompt(context.localeTag, latest, stage, learnerTurns.length, context.turns);
    }
    const currentPrompt = [...context.turns].reverse().find((turn) => turn.role === "coach")?.text ?? "";
    if (transcriptUnavailable(latest)) {
      return `I couldn't hear the words in your response. Please try again: ${currentPrompt}`;
    }
    const assessment = assessResponse(currentPrompt, latest);
    if (assessment.outcome !== "answered") {
      if (!assessment.noUsableSpeech) {
        const profile = evaluateAdaptiveConversation(context.turns, context.localeTag);
        if (assessment.promptKind !== "introduction") {
          const expansion = createGroundedExpansionPrompt(profile, latest, context.turns);
          if (expansion) return expansion;
        }
        // A brief name, occupation, place, or interest is still usable content.
        // Continue from it instead of sending the same introduction/retry again.
        return createConnectedAdaptivePrompt("warmup", profile, latest, context.turns);
      }
      return createRepairResponse(assessment);
    }

    const turnNumber = countAnsweredResponses(context.turns);
    const profile = evaluateAdaptiveConversation(context.turns, context.localeTag);
    const plannedStage = adjustInterviewStage(selectInterviewStage(context.timing, turnNumber), profile.currentStage);

    const coachTurns = context.turns.filter((turn) => turn.role === "coach").map((turn) => turn.text);
    if (plannedStage === "wrap") {
      return chooseUnaskedPrompt([createAdaptivePrompt("wrap", profile), ...alternatePrompts.wrap], coachTurns);
    }

    let nextPrompt: string;
    if (turnNumber === 1 && /tell me about yourself|learn about you|details about you/i.test(currentPrompt)) {
      nextPrompt = createPersonalizedAdaptiveFollowUp(profile, latest, context.turns) ?? createConnectedAdaptivePrompt("warmup", profile, latest, context.turns);
    } else {
      nextPrompt = createConnectedAdaptivePrompt(plannedStage === "warmup" ? "description" : plannedStage, profile, latest, context.turns);
    }
    return nextPrompt;
  }

  async createClosingTurn(context: ConversationContext): Promise<string> {
    const localized = getLocalizedInterviewScript(context.languagePackId);
    if (localized) return localized.closing;
    return "Thank you for practicing with me today. Your conversation has been saved, and you can now review your recording and transcript.";
  }
}
