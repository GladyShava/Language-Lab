export interface EnglishTopic {
  id: string;
  subject: string;
  clarification: string;
  questions: {
    warmup: readonly string[];
    experience: readonly string[];
    complication: readonly string[];
    opinion: readonly string[];
  };
  match: RegExp;
}

// Concrete situations take precedence over incidental mentions of work or school.
const situationTopics: readonly EnglishTopic[] = [
  {
    id: "supplier", subject: "supplier delays", clarification: "What happened when a supplier was late, and what did you do?",
    match: /\b(supplier|shipping|shipment|installation crew|equipment dimensions|equipment drawings|layout review)\b|\bequipment.{0,35}\b(?:delivery|late|delay)/i,
    questions: {
      warmup: ["How do you organize work when another person or supplier needs to finish something first?", "What do you check when you are waiting for a supplier delivery?"],
      experience: ["Tell me about a supplier delay that affected your plans. How did you respond?", "Describe a time you changed your work plan while waiting for equipment or information."],
      complication: ["Imagine a supplier says equipment will arrive two weeks late. What would you ask the supplier, and how would you adjust your plan?", "Imagine a supplier cannot confirm a delivery date. How would you explain what you need and negotiate a next step?"],
      opinion: ["When choosing a supplier, how do you weigh price against reliability?", "What makes communication useful when a supplier cannot prevent a delay?"],
    },
  },
  {
    id: "neighborhood", subject: "your neighborhood", clarification: "What is living in your neighborhood like?",
    match: /\b(neighbou?r|neighbou?rhood|upstairs|noise|noisy)\b|\b(?:loud|late).{0,25}\bmusic\b|\bbass.{0,30}\b(?:downstairs|wall|night|loud)\b/i,
    questions: {
      warmup: ["What do you like about living in your neighborhood?", "What makes a neighborhood comfortable for you?"],
      experience: ["Tell me about a problem you had where you lived. How did you handle it?", "Describe a conversation with a neighbor that helped you understand each other."],
      complication: ["Imagine a neighbor plans a noisy party before a morning when you need to get up early. What would you say to the neighbor?", "Imagine noise continues after you have spoken to a neighbor. What would you do next?"],
      opinion: ["How can neighbors balance enjoying their homes with respecting other people's needs?", "When should a property manager help with a disagreement between neighbors?"],
    },
  },
  {
    id: "housing", subject: "choosing a home", clarification: "What matters to you when choosing an apartment or a place to live?",
    match: /\b(apartments?|rent(?:ing|al)?|lease|leasing|commute|commuting)\b/i,
    questions: {
      warmup: ["What matters most to you when choosing an apartment or a place to live?", "How do you balance the cost of a home with the journey to work or school?"],
      experience: ["Tell me about a place you considered living in. What helped you decide?", "Describe a time the journey from a home changed your opinion of that home."],
      complication: ["Imagine an apartment is available, but the lease starts before you can move in. What would you ask the leasing agent?", "Imagine an apartment you like costs more than you planned. How would you discuss your options with the agent?"],
      opinion: ["Would you pay more to live closer to work or school? What would affect your decision?", "Which matters more to you in a home: extra space or a convenient location? Why?"],
    },
  },
  {
    id: "shopping", subject: "shopping and customer service", clarification: "How do you decide what to buy, or what to do when a purchase goes wrong?",
    match: /\b(shopping|purchases?|refund|seller|replacement|damaged|cracked|furniture)\b|\bonline\s+(?:order|shopping)\b|\bcustomer service\b|\bbuy.{0,45}\b(?:online|clothes|items)\b/i,
    questions: {
      warmup: ["What do you prefer to buy online, and what do you prefer to choose in person?", "What do you check before deciding to buy something?"],
      experience: ["Tell me about a purchase that went wrong. How did you try to resolve the problem?", "Describe a time a seller helped you with a damaged item or a return."],
      complication: ["Imagine a replacement for a damaged purchase will take three weeks, but you need the item sooner. What would you ask customer service?", "Imagine a seller offers a repair when you would prefer a refund. How would you explain what you need?"],
      opinion: ["What makes customer service good when a business cannot fix a purchase problem immediately?", "How do you balance convenience and confidence in the quality of a purchase?"],
    },
  },
  {
    id: "community-event", subject: "community events", clarification: "What kinds of community events do you enjoy, and why?",
    match: /\b(festivals?|caterer|venue|attendees|registrations?)\b|\b(?:community events?|outdoor markets?)\b|\b(?:organiz\w*|plan\w*).{0,35}\bevent\b|\bdinner.{0,45}\b(?:students|guests)\b/i,
    questions: {
      warmup: ["What kinds of community events do you enjoy, and what do you like about them?", "What makes people feel welcome at a community event?"],
      experience: ["Tell me about a community event you attended or helped organize. What happened?", "Describe a change that had to be made when planning an event. How was it handled?"],
      complication: ["Imagine the room for a community event becomes unavailable on the morning of the event. What would you do first?", "Imagine more people register for a community event than expected. How would you adjust the venue and arrangements?"],
      opinion: ["For a welcome event, would you spend more of the budget on food or activities? Why?", "How can a community event help people form connections that last after the event?"],
    },
  },
  {
    id: "language-learning", subject: "learning a language", clarification: "Which language would you like to practice, and what would you like to be able to do?",
    match: /\b(?:learn|learning|improve|practice|practise|speak|speaking|spoke|study|studying)\s+(?:my\s+)?(?:Spanish|English|French|Japanese|Chinese|Shona|another language|a language)\b|\blanguage\s+(?:class|school|lesson|learning|course|partner)\b|\b(?:Spanish|French|Japanese|Chinese|Shona).{0,45}\b(?:conversation|directions|server)\b|\bserver.{0,45}\b(?:repeat|slow)/i,
    questions: {
      warmup: ["Which language would you like to improve, and what would you like to be able to do in it?", "What helps you feel comfortable when speaking another language?"],
      experience: ["Tell me about a time you spoke another language outside a class. What happened?", "Describe a time you asked someone to explain or repeat something in another language."],
      complication: ["Imagine a language school's evening class is full, and the available lessons do not fit your schedule. What would you ask the coordinator?", "Imagine someone speaks too quickly in the language you are learning. How would you keep the conversation going?"],
      opinion: ["What would help language learners feel more comfortable speaking in front of others?", "When is feedback most helpful during a language conversation? Why?"],
    },
  },
  {
    id: "fitness", subject: "your exercise routine", clarification: "What do you do to stay active, and how does it fit into your day?",
    match: /\b(fitness|exercise|workouts?|gym|stay active)\b|\b(?:like|enjoy|love|go)\s+walking\b|\b(?:daily|regular)\s+walks?\b/i,
    questions: {
      warmup: ["What do you do to stay active, and how do you fit it into your day?", "What do you enjoy about your exercise routine?"],
      experience: ["Tell me about a time you changed your exercise routine. What led to the change?", "Describe a time you found a way to stay active during a busy week."],
      complication: ["Imagine a gym changes its opening hours and the new schedule does not fit your day. What would you ask the manager?", "Imagine you have much less time for exercise next week. How would you adapt your routine?"],
      opinion: ["Why do people sometimes stop an exercise routine they were excited to start?", "How would you balance an ambitious fitness goal with a routine you can maintain?"],
    },
  },
  {
    id: "moving", subject: "settling into a new place", clarification: "What did you notice when you moved to a new place?",
    match: /\bmov(?:ed|ing)\s+(?:to|abroad)\b|\bnew\s+(?:country|place)\b|\b(adjusting|misunderstanding|cultural differences)\b|\bcoffee.{0,35}\binvit|\binvit.{0,35}\bcoffee/i,
    questions: {
      warmup: ["What did you notice when you first moved to a new place?", "What helps you feel at home when a place is unfamiliar?"],
      experience: ["Tell me about a misunderstanding you had while settling into a new place. How did you resolve it?", "Describe a time someone helped you feel welcome in a new place."],
      complication: ["Imagine a new student says classmates are friendly but weekends feel lonely. What practical first step would you suggest?", "Imagine an invitation in a new place is unclear. How would you find out what the other person means?"],
      opinion: ["What can a school or community do to help newcomers form friendships?", "What makes support useful when someone is adjusting to a new place?"],
    },
  },
  {
    id: "learning-technology", subject: "learning tools", clarification: "What tools or examples help you learn something new?",
    match: /\b(learning tool|voice recorder|demonstration|AI tutor|AI language tutor|tutorial)\b|\b(?:learn|learning|practice|practicing|study|studying).{0,65}\b(?:technology|tool|video|AI)\b|\b(?:technology|tool|video|AI).{0,65}\b(?:learn|learning|practice|studying)\b|\brecord.{0,40}\bpresentation\b/i,
    questions: {
      warmup: ["What tools or examples do you use when learning something new?", "How do you decide whether a learning tool is helping you?"],
      experience: ["Describe a time a learning tool helped you notice something you could improve. What did you change?", "Tell me about a time you tried a demonstration or example and then practiced the task yourself."],
      complication: ["Imagine an AI tutor interrupts every sentence to correct mistakes. What would you ask it to change?", "Imagine a learning tool gives advice that does not match what you need. How would you check the advice and continue learning?"],
      opinion: ["What can a human conversation partner offer that an AI tutor may struggle to provide?", "How should learners balance using a helpful tool with trying a task independently?"],
    },
  },
  {
    id: "teamwork", subject: "working with a team", clarification: "What happened when people on a team had different ideas, and what did you do?",
    match: /\b(team|teammate|teamwork|colleague|collaboration)\b|\b(?:disagreement|disagreed|conflict).{0,45}\b(?:project|work|presentation)\b|\bpresentation.{0,45}\b(?:numbers|figures|verify)/i,
    questions: {
      warmup: ["What do you enjoy about teamwork in your work or studies?", "How do different skills help people work together on a project?"],
      experience: ["Tell me about a disagreement on a team project. How did you work toward a decision?", "Describe a time you and a teammate combined different skills to solve a problem."],
      complication: ["Imagine a teammate says an urgent deadline leaves no time to check important information. How would you discuss a workable compromise?", "Imagine two teammates disagree about the next step on a project. What would you say to help them move forward?"],
      opinion: ["When should a team leader step in to resolve a disagreement?", "How should a team balance finishing quickly with checking the quality of its work?"],
    },
  },
];

const interestTopics: readonly EnglishTopic[] = [
  {
    id: "photography", subject: "photography", clarification: "What do you enjoy taking photographs of?",
    match: /\b(photograph\w*|camera|portraits?)\b|\btaking pictures\b/i,
    questions: {
      warmup: ["What do you enjoy most about photography as an activity?", "What do you like taking photographs of, and why?", "How did you become interested in photography?", "What do you look for before taking a photograph?"],
      experience: ["Tell me about a photograph you enjoyed taking. What was happening, and how did you take it?", "Describe a time you changed your approach while taking photographs. What made you change it?", "Tell me about something photography helped you notice that you might otherwise have missed.", "Describe a photograph that matters to you. What does it help you remember?", "Tell me about a time you learned a photography technique. How did you practice it?"],
      complication: ["Imagine you want to take a photograph but the light is poor. How would you adjust your plan?", "Imagine someone is uncomfortable being photographed. How would you respond?", "Imagine you have little time to photograph an important occasion. How would you decide what to capture?", "Imagine a photograph does not turn out as you hoped. What would you try next?"],
      opinion: ["How do you balance making a photograph visually interesting with representing a person honestly?", "What makes a photograph meaningful to you beyond its technical quality?", "How has photography changed the way you pay attention to everyday life?", "When would you keep a spontaneous photograph rather than try to recreate the moment?", "What do you think people gain from taking photographs instead of only looking at a scene?"],
    },
  },
  {
    id: "cooking", subject: "cooking", clarification: "What do you like to cook, and how do you prepare it?",
    match: /\b(cook\w*|recipes?|baking|bake)\b|\bprepar\w*.{0,35}\b(?:meal|dish)\b/i,
    questions: {
      warmup: ["What do you like to cook, and what do you enjoy about making it?", "How did you learn to prepare a dish you enjoy?"],
      experience: ["Tell me about a time you cooked a meal that mattered to you. What happened?", "Describe a time you changed a recipe. How did the meal turn out?"],
      complication: ["Imagine you are cooking and an important ingredient is unavailable. How would you adapt the meal?", "Imagine a guest cannot eat an ingredient you planned to use. How would you change the meal?"],
      opinion: ["What makes preparing a meal valuable to you beyond the food itself?", "How do you balance following a recipe with trying your own ideas?"],
    },
  },
  {
    id: "pets", subject: "caring for pets", clarification: "What do you enjoy about spending time with pets?",
    match: /\b(pets?|dogs?|pupp(?:y|ies)|cats?|kittens?|animals?)\b/i,
    questions: {
      warmup: ["What do you enjoy about spending time with pets or animals?", "What have you learned from caring for an animal?"],
      experience: ["Tell me about a memorable experience with a pet or animal. What happened?", "Describe a time you had to understand what an animal needed."],
      complication: ["Imagine a friend asks you to look after a pet whose routine you do not know. What would you ask before agreeing?", "Imagine a pet is frightened in an unfamiliar place. How would you respond?"],
      opinion: ["What should someone consider before taking responsibility for a pet?", "How can spending time with animals affect people's everyday lives?"],
    },
  },
  {
    id: "music", subject: "music", clarification: "What kind of music do you enjoy listening to or making?",
    match: /\b(music|piano|guitar|singing|instrument|musician|band|concert)\b/i,
    questions: {
      warmup: ["What kind of music do you enjoy, and when do you listen to it or play it?", "How did you become interested in music?"],
      experience: ["Tell me about a memorable experience listening to or making music.", "Describe a time music affected your mood or helped you connect with someone."],
      complication: ["Imagine you want to practice music but it might disturb someone nearby. How would you agree on a solution?", "Imagine a music event changes its schedule and you can no longer attend. What would you do?"],
      opinion: ["What makes music meaningful to people with different backgrounds?", "How do you think making music compares with listening to music?"],
    },
  },
  {
    id: "travel", subject: "travel", clarification: "Where have you traveled, and what do you remember about the experience?",
    match: /\b(travel\w*|trip|journey|vacation|flight|airport|luggage|visited)\b/i,
    questions: {
      warmup: ["What do you enjoy about visiting a different place?", "How do you decide what to do when planning a trip?"],
      experience: ["Tell me about a trip you remember well. What happened during the trip?", "Describe a time a travel plan changed. How did you respond?"],
      complication: ["Imagine your luggage does not arrive after a flight. How would you explain the problem and ask for help?", "Imagine transport is cancelled during a trip. How would you work out an alternative?"],
      opinion: ["What can people learn from traveling that is difficult to learn at home?", "How do you balance planning a trip with leaving room for unexpected experiences?"],
    },
  },
  {
    id: "family", subject: "your family", clarification: "What do you enjoy doing with your family?",
    match: /\b(family|mother|father|sister|brother|parents?|grandmother|grandfather|grandparents?|relatives?)\b/i,
    questions: {
      warmup: ["What do you enjoy doing with your family?", "What is a family tradition that matters to you?"],
      experience: ["Tell me about a family experience that you remember clearly. What happened?", "Describe a time someone in your family helped you learn something."],
      complication: ["Imagine a family responsibility conflicts with another commitment. How would you discuss a solution?", "Imagine family members prefer different plans for a celebration. How would you help reach an agreement?"],
      opinion: ["How can family experiences influence people's choices?", "How do you balance family traditions with making your own decisions?"],
    },
  },
];

const generalTopics: readonly EnglishTopic[] = [
  {
    id: "technology", subject: "technology", clarification: "How do you use technology in everyday life?",
    match: /\b(technology|digital|computer|internet|AI)\b/i,
    questions: {
      warmup: ["How do you use technology in everyday life?", "Which kind of technology do you find useful, and why?"],
      experience: ["Tell me about a time technology helped you solve a problem.", "Describe a time technology did not work as expected. What did you do?"],
      complication: ["Imagine a digital tool you depend on stops working before an important task. How would you continue?", "Imagine people disagree about using a new technology. How would you explain your recommendation?"],
      opinion: ["How do you balance the convenience of technology with its possible drawbacks?", "What should people consider before depending on a new digital tool?"],
    },
  },
  {
    id: "work-studies", subject: "your work or studies", clarification: "What do you do for work or study, and what do you like about it?",
    match: /\b(work|job|career|company|profession|study|studies|student|school|university|class)\b|\b(?:my|a|the|this|that)\s+course\b|\bcourse\s+(?:at|in|on|about)\b|\b(?:I am|I'm|I work as)\s+(?:an?\s+)?(?:engineer|teacher|nurse|accountant|doctor|designer|programmer|researcher|lawyer|artist|farmer|chef|manager)\b/i,
    questions: {
      warmup: ["What do you enjoy most about your work or studies, and why?", "What is a typical day in your work or studies like?"],
      experience: ["Tell me about a specific experience that made your work or studies meaningful.", "Describe a time you learned something useful in your work or studies. How did you use it?"],
      complication: ["Imagine an important deadline in your work or studies changes unexpectedly. How would you discuss a practical plan?", "Imagine you need help with a task in your work or studies. How would you explain what you need?"],
      opinion: ["How do you balance getting work done quickly with making sure it is done well?", "What makes work or study meaningful beyond completing a task?"],
    },
  },
  {
    id: "place", subject: "a place important to you", clarification: "What is a place that matters to you like?",
    match: /\b(hometown|city|town|village|community|country)\b|\b(?:live|lived|grew up)\s+(?:in|near)\b|\b(?:I am|I'm)\s+from\b/i,
    questions: {
      warmup: ["What is daily life like in a place that is important to you?", "What do you enjoy about the place you come from or live in?"],
      experience: ["Tell me about an experience that made a place important to you.", "Describe a change you noticed in a place you know well."],
      complication: ["Imagine someone is visiting a place you know well but their plans change. How would you help them find another option?", "Imagine people disagree about a change to a place you care about. How would you explain your view?"],
      opinion: ["What would you preserve about a place important to you, and what would you change?", "How can a place influence people's sense of belonging?"],
    },
  },
];

export function findEnglishTopic(response: string): EnglishTopic | null {
  const segments = response.split(/[.!?]+|[\r\n]+/)
    .map((segment) => segment.trim().replace(/^of course\b[,:; -]*\s*/i, ""))
    .filter((segment) => segment && !/^(?:(?:hi|hello|hey|good morning|good afternoon|good evening)(?:[, ]+Maya)?|(?:thank you|thanks)(?: very much| so much)?(?: for (?:interviewing me(?: today)?|your (?:time|help|work)|(?:the|this) (?:interview|conversation|opportunity)|speaking with me))?)(?:[, ]+Maya)?$/i.test(segment))
    .reverse();
  for (const group of [situationTopics, interestTopics, generalTopics]) {
    for (const segment of segments) {
      const found = group.find((topic) => topic.match.test(segment));
      if (found) return found;
    }
  }
  return null;
}
