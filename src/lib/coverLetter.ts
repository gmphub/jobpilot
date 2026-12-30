import type { Job, Profile, TailoredBullet, Tone } from '../types';
import { postingRequirements, postingTerms, tailorCV } from './tailoring';
import { normalize, plainEvidence } from './text';

interface Assignment {
  match: RegExp;
  lead: 'question' | 'example' | 'proposal' | 'sample';
  subject: string;
  question: string;
  proposal: string;
  check: string;
  review: string;
}

// Posting text selects a concrete problem. It is never copied into the letter as an
// instruction, qualification or accomplishment. All proposed work is conditional.
const assignments: Assignment[] = [
  {
    match: /\b(design systems?|component librar\w+|reusable components?|design tokens?)\b/i,
    lead: 'question', subject: 'design systems',
    question: 'When two teams need a slightly different version of the same control, how do they decide whether to reuse it?',
    proposal: 'I would compare one component across several screens with a designer and an engineer. Together we could define its states, agree on the exceptions and write a usage example. I would then ask another team to build a screen from that guidance and flag anything they still had to guess.',
    check: 'For the design system, I would check whether a second team could reuse the same component without adding another variant.',
    review: 'a component your team is considering for the shared library'
  },
  {
    match: /\b(usability test\w*|user research|ux research|user interviews?|research participants?|qualitative research)\b/i,
    lead: 'example', subject: 'user research',
    question: 'Which design decision would change if we watched someone try the task for the first time?',
    proposal: 'I would agree on that decision with the product team before recruiting participants. In each session I would give the participant a goal and record where they pause, backtrack or ask a question. Those observations would guide a small prototype change and a second round of usability testing.',
    check: 'I would validate that choice through user research, asking people to try the task while I recorded where they needed help.',
    review: 'which product decision you want research to inform next'
  },
  {
    match: /\b(accessibility|accessible interfaces?|screen readers?|wcag|a11y|inclusive design)\b/i,
    lead: 'proposal', subject: 'accessibility',
    question: 'Could someone complete the same task with a keyboard and a screen reader, including recovery from an error?',
    proposal: 'I would take one common task from start to finish, checking the focus order, labels and feedback at each step. For every barrier I found, I would document how to reproduce it, propose a change and repeat the task with someone who relies on that mode of access.',
    check: 'An accessibility check would include trying the same task without a mouse and verifying that errors are announced in the right order.',
    review: 'which accessibility barriers your users report most often'
  },
  {
    match: /\b(brand (?:identity|design|guidelines)|visual identit\w+|graphic design\w*|marketing materials|campaign assets|typography|visual design\w*)\b/i,
    lead: 'sample', subject: 'visual design',
    question: 'What should someone take away from the design after seeing it for just a few seconds?',
    proposal: 'I would take one message and lay it out in two formats, starting with the smallest one. I would test the type, contrast and image crop at the sizes people actually see. A quick review with someone outside the project would show which details they noticed first.',
    check: 'To keep the visual design consistent across formats, I would document the type scale, spacing and image treatment alongside a finished example.',
    review: 'how you want the brand to come across in the next piece of work'
  },
  {
    match: /\b(product design\w*|ux|ui|user (?:experience|flows?|interfaces?)|wirefram\w+|interaction design|prototypes?|prototyping|mobile apps?)\b/i,
    lead: 'question', subject: 'product design',
    question: 'Where does a user have to stop and work out what a screen is asking them to do?',
    proposal: 'I would map the steps in one frequent user flow, then prototype two ways through the most confusing point. Watching people try both versions would show me which labels and controls need work. I would take the clearer version through its empty, loading and error states with engineering.',
    check: 'I would also test the interface with a first-time user and ask them to explain what each action would do before selecting it.',
    review: 'a user flow your team would like to simplify'
  },
  {
    match: /\b(sales (?:training|enablement|coach\w*|representatives?)|sdrs?|discovery calls?|objection handling|sales teams?|revenue enablement)\b/i,
    lead: 'sample', subject: 'sales coaching',
    question: 'What should a new representative be able to do when a conversation moves away from the script?',
    proposal: 'I would ask a manager for a common objection and two anonymised examples of how a representative handled it. The team could practise asking a follow-up question, listening for a need and agreeing on a next step. A manager could use the same criteria to coach a later call.',
    check: 'To support sales coaching, I would give managers one behaviour to listen for on the next discovery call and a way to record progress.',
    review: 'the part of a customer conversation that new representatives find most difficult'
  },
  {
    match: /\b(compliance|regulatory|mandatory training|risk training)\b/i,
    lead: 'proposal', subject: 'compliance training',
    question: 'Which detail changes what a member of staff should do, and when should they ask for guidance?',
    proposal: 'I would ask a subject specialist to choose two cases that look similar but require different decisions. I would turn them into a short exercise with a reference to the relevant rule after each choice. A third, unfamiliar case would show whether people could apply the rule on their own.',
    check: 'For compliance, I would ask a specialist to check every decision against the policy and flag any case that needs escalation.',
    review: 'a policy change that staff need to apply in daily work'
  },
  {
    match: /\b(needs analysis|training needs|performance gaps?)\b/i,
    lead: 'proposal', subject: 'needs analysis',
    question: 'Where does someone who understands the instructions still struggle to complete the task?',
    proposal: 'I would ask a support specialist to show me a recent case and compare it with a successful one. A missing explanation, a confusing screen and a lack of practice call for different changes. I would test the smallest useful change with the people who raised the problem.',
    check: 'To check the learning need, I would compare what people say they find difficult with what they do when they reach that step.',
    review: 'which recurring support questions are most important to resolve'
  },
  {
    match: /\b(partner enablement|product documentation|technical training)\b/i,
    lead: 'example', subject: 'partner enablement',
    question: 'Which product question should a partner be able to answer without calling your team?',
    proposal: 'I would take a question from a partner, find the answer in the product documentation and turn the steps into a short demonstration. A partner could try the same process on a different case with just a one-page reference. I would revise the reference wherever they still needed a prompt.',
    check: 'I would check the material against the product documentation with a technical reviewer so partners could rely on each step during a customer conversation.',
    review: 'a product change your partners need to explain to customers'
  },
  {
    match: /\b(microlearning|mobile.first learners?|low.bandwidth|printable job aids?|video lessons?)\b/i,
    lead: 'sample', subject: 'short, practical lessons',
    question: 'What should someone still be able to practise if they have to put the lesson aside after a few minutes?',
    proposal: 'I would sketch a brief demonstration and a matching job aid. Both would use the same steps and visual cues, so someone could stop at any point and resume without replaying the whole lesson. A quick trial on a small screen would show where the instructions need to be clearer.',
    check: 'I would also produce a compact job aid for people who need the key steps close at hand while they practise.',
    review: 'which lesson would be most useful to learners on a phone'
  },
  {
    match: /\b(customer (?:academy|education|training|onboarding)|product education|feature adoption)\b/i,
    lead: 'question', subject: 'customer education',
    question: 'What can a new customer accomplish in their first session that would make them want to return?',
    proposal: 'I would choose an outcome with the support team and work backwards from it. A short demonstration would lead into a task in the product, with help at the point where customers usually get stuck. I would compare support questions before and after the pilot to decide what to change.',
    check: 'A useful test of customer education would be whether a customer can use the same feature for a new purpose a week later.',
    review: 'the first milestone that matters to your customers'
  },
  {
    match: /\b(onboarding|induction|new hires?|new starters?)\b/i,
    lead: 'example', subject: 'onboarding',
    question: 'Which task still needs a colleague’s help at the end of the first week?',
    proposal: 'I would pair a recent starter with an experienced colleague and ask them to walk through that task. Their different explanations would help me find the missing steps. I would build those steps into a guided exercise, then check whether the next group could work through a fresh example independently.',
    check: 'I would make this part of onboarding by giving new starters one independent task and asking them to record each point where they needed help.',
    review: 'how your team decides when someone is ready to work independently'
  },
  {
    match: /\b(lms|learning management systems?|enrolments?|enrollments?|learning analytics|course reporting)\b/i,
    lead: 'sample', subject: 'LMS administration',
    question: 'When someone appears to be behind, is the problem access, an unclear assignment or a difficult lesson?',
    proposal: 'I would trace one course from enrolment through completion using a test learner account. I would compare the messages and activities learners actually see with the report their manager receives. Any mismatch would give us a specific correction to make and a way to verify the next report.',
    check: 'I would compare the completion record in the LMS with the work a learner actually submitted, so managers could trust the report.',
    review: 'which decisions your managers need to make from course reports'
  },
  {
    match: /\b(teach(?:ing)? (?:[a-z]+ )?(?:english|languages?|italian|portuguese)|language (?:teacher|school|classes|learning|instruction)|english (?:teachers?|classes|conversation|lessons?)|esl|efl|tesol)\b/i,
    lead: 'example', subject: 'language teaching',
    question: 'What conversation should a learner feel ready to have outside the classroom after this lesson?',
    proposal: 'I would open with a short exchange and let learners try it in pairs before explaining the language they need. I would use their first attempts to choose one point to practise. Changing the situation for a second conversation would show whether they can adapt what they learned.',
    check: 'I would then invite learners to put the same language to use in a second conversation with a different partner and a new goal.',
    review: 'the situations your learners most want to handle with confidence'
  },
  {
    match: /\b(assessments?|scenarios?|simulations?|rubrics?|certification (?:design|programmes?)|exams?)\b/i,
    lead: 'question', subject: 'assessment design',
    question: 'What would distinguish a sound decision from a lucky guess on an assessment?',
    proposal: 'I would ask a subject specialist to explain the reasoning behind a difficult choice. I would use that explanation to write a scenario, plausible alternatives and feedback for each response. Two reviewers could then score a small set of answers independently and compare where their interpretations differ.',
    check: 'For the assessment, I would change one detail in the example and ask people to explain how that changes their decision.',
    review: 'how you currently judge the quality of a learner’s response'
  },
  {
    match: /\b(curricul(?:um(?! vitae)|a)|lesson (?:plans?|structures|sequences)|unit plans?|grade.level|k-12|school teachers?|classroom teachers?)\b/i,
    lead: 'example', subject: 'curriculum design',
    question: 'What should students be able to explain at the end of a unit that they could only recognise at the start?',
    proposal: 'I would draft the final task first and work back through the ideas students need to practise. I would pilot one lesson with a teacher and look through a few samples of student work together. The errors that recur would guide the examples and sequence in the next lesson.',
    check: 'I would check the sequence of the curriculum with a teacher by tracing one skill from the first example to the final independent task.',
    review: 'a unit where students tend to lose the thread between lessons'
  },
  {
    match: /\b(workshops?|classroom training|facilitat\w+|instructor.led|train the trainer|blended learning)\b/i,
    lead: 'question', subject: 'facilitation',
    question: 'How much of a session can participants spend practising the skill they came to learn?',
    proposal: 'I would build a workshop around a task from the participants’ day, with a short demonstration followed by paired practice. The facilitator guide would include likely questions, prompts for quieter participants and a debrief. A follow-up exercise would give people a chance to try the same skill at work.',
    check: 'I would give facilitators a short guide to running the activity, with prompts for common mistakes and one question for the debrief.',
    review: 'the activity you most want participants to try after a workshop'
  },
  {
    match: /\b(e.learning|elearning|microlearning|self.paced|storyboard\w*|video lessons?|job aids?|online courses?|instructional design\w*|learning (?:experience|design)\w*)\b/i,
    lead: 'question', subject: 'learning design',
    question: 'If someone has only a few minutes to practise, which part of the task deserves that time?',
    proposal: 'I would turn one example from a subject expert into a short storyboard. A learner could see the task once, try it independently and get feedback on the step that caused difficulty. I would test that sequence with a small group before building the rest of the materials.',
    check: 'I would also prepare a short learning activity that people could revisit independently, with a worked example and a chance to practise.',
    review: 'an example your team would like to turn into a practical learning activity'
  }
];

function priorities(job: Job): Assignment[] {
  const found = new Set<Assignment>();
  for (const clause of postingRequirements(job)) {
    for (const item of assignments) if (item.match.test(clause)) found.add(item);
  }
  if (!found.size) {
    const titleMatch = assignments.find(item => item.match.test(job.title));
    if (titleMatch) found.add(titleMatch);
  }
  // Generic discipline names in a heading do not outweigh a concrete assignment.
  const broad = ['learning design', 'product design'];
  return [...found].sort((a, b) => Number(broad.includes(a.subject)) - Number(broad.includes(b.subject)));
}

function sentence(text: string): string {
  const value = text.trim().replace(/;\s+/g, ', ');
  return /[.!?]$/.test(value) ? value : value + '.';
}

// Preserve complete CV statements and their employer. A noun fragment, a metric,
// or an unusually long bullet must not become an invented "I did ..." claim.
function example(bullet: TailoredBullet, profile: Profile): string {
  const experience = profile.experiences.find(item => item.id === bullet.experienceId);
  const text = bullet.text.replace(/^[\s•-]+/, '').replace(/\s+/g, ' ').trim();
  if (!experience || !text || text.length > 360) return '';
  const organisation = experience.organisation?.trim();
  const origin = !organisation ? '' : /^independent /i.test(organisation)
    ? `In my ${organisation.toLowerCase()}, ` : `At ${organisation}, `;
  if (/^I\s/.test(text)) return origin + sentence(text);
  if (!/^(?:[a-z]+ed|built|taught|ran|led|drove|wrote|grew|oversaw|made|took|won|own|use|manage|design|teach|lead)\b/i.test(text)) return '';
  return origin + 'I ' + sentence(text[0].toLowerCase() + text.slice(1));
}

function bestExample(job: Job, profile: Profile, task?: Assignment) {
  const { bullets } = tailorCV(job, profile);
  const ranked = bullets.filter(b => b.relevance > 0).sort((a, b) => b.relevance - a.relevance);
  const direct = task ? ranked.filter(b => task.match.test(b.text)) : [];
  const examples = (direct.length ? direct : ranked).map(b => example(b, profile)).filter(Boolean);
  return examples[0] || (profile.summary?.trim() && profile.summary.length <= 340 ? sentence(profile.summary) : '');
}

function support(job: Job, profile: Profile, task?: Assignment, exampleBullets?: string[]) {
  // The runner may select evidence, never supply new wording or unrelated credentials.
  const allowed = new Set(profile.experiences.flatMap(item => item.bullets.map(b => b.trim())));
  const selected = [...new Set(exampleBullets)].filter(b => b && b.length <= 420 && allowed.has(b)).slice(0, 2);
  const evidence = selected.length
    ? selected.map(b => '• ' + (/[.!?]$/.test(b) ? b : b + '.')).join('\n')
    : bestExample(job, profile, task);
  const terms = postingTerms(job, profile);
  const missing = terms.filter(term => !normalize(evidence).includes(normalize(term))).slice(0, 2);
  if (!missing.length) return evidence;
  const list = new Intl.ListFormat('en').format(missing.map(term =>
    profile.skills.includes(term) && !/[A-Z]{2}/.test(term) ? term.toLowerCase() : term));
  return [evidence, `I could draw on my experience with ${list} for this work.`].filter(Boolean).join(selected.length ? '\n\n' : ' ');
}

const voices = {
  direct: { hello: 'Dear Hiring Team', interest: 'I am applying for', discuss: 'I would like to discuss', close: 'Kind regards' },
  warm: { hello: 'Hello', interest: 'I was drawn to', discuss: 'I would love to hear more about', close: 'Best wishes' },
  formal: { hello: 'Dear Hiring Committee', interest: 'Please consider my application for', discuss: 'I would welcome a discussion about', close: 'Yours sincerely' }
};

export function generateCoverLetter(job: Job, profile: Profile, tone: Tone = 'direct', exampleBullets?: string[]): string {
  if (/metadata.only listing|linkedin job alert match|alert email carries no job description|open the posting on linkedin/i.test(job.description)) return '';
  if ([job.title, job.company].some(value => !value?.trim() || value.length > 150 || /[\r\n<>]|https?:\/\/|\bignore (?:all |any )?(?:prior|previous) instructions\b/i.test(value))) return '';
  const voice = voices[tone];
  const role = `the ${plainEvidence(job.title)} position at ${plainEvidence(job.company)}`;
  const [task, related] = priorities(job);
  const evidence = support(job, profile, task, exampleBullets);
  const interest = sentence(`${voice.interest} ${role}`);
  const thanks = 'Thank you for considering my application.';
  let paragraphs: string[];
  if (!task) {
    // No reliable responsibilities were supplied. Avoid attributing a project to the employer.
    paragraphs = [interest, evidence, `${voice.discuss} the first project you have in mind for this role and how you would measure its success. ${thanks}`];
  } else {
    const discussion = `${voice.discuss} ${task.review}. ${thanks}`;
    const question = sentence(`${task.question} I would use that question to guide my work on ${task.subject} in ${role}`);
    const bridge = `My first priority would be ${task.subject}.`;
    const plan = [task.proposal, related?.check].filter(Boolean).join(' ');
    if (task.lead === 'sample') {
      paragraphs = [`${interest} Here is how I would approach ${task.subject}.`, plan, evidence, `${task.question} ${discussion}`];
    } else if (task.lead === 'example' && evidence && !exampleBullets?.length) {
      paragraphs = [evidence, `${interest} ${bridge} ${task.question}`, plan, discussion];
    } else if (task.lead === 'proposal' || task.lead === 'example') {
      paragraphs = [`${interest} ${bridge} ${task.question}`, task.proposal, evidence, [related?.check, discussion].filter(Boolean).join(' ')];
    } else {
      paragraphs = [question, evidence, plan, discussion];
    }
  }
  return [`${voice.hello},`, ...paragraphs.filter(Boolean), `${voice.close},\n${profile.name.trim()}`].join('\n\n');
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
