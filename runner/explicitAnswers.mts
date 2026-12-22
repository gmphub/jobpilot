import type { Locator } from 'playwright';
import type { ProfessionalContext } from '../src/lib/selectedSubmission';

/** An answer the owner entered for this particular application. */
export interface ExplicitFormAnswer {
  question: string;
  answer: string;
  source?: 'profile' | 'cv' | 'user-entered' | 'generated' | 'jobpilot-generated';
  confidence?: 'high' | 'medium' | 'low';
}

const normalize = (text: string) =>
  text.replace(/✱|\*/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');

const sensitiveQuestion =
  /\b(?:gender|sex(?:ual)? orientation|race|ethnic(?:ity)?|hispanic|latino|transgender|veteran|armed forces|disabilit(?:y|ies)|pronouns?|date of birth|marital status|religion|national origin|age)\b/i;

/**
 * Fill only one uniquely matching Lever question with an exact answer.
 * Existing values, ambiguous labels and optional demographic questions remain untouched.
 * This function never submits or advances the form.
 */
export async function fillExplicitLeverAnswers(
  scope: Locator,
  answers: ExplicitFormAnswer[]
): Promise<number> {
  if (!Array.isArray(answers) || answers.length > 50) return 0;

  const labels = scope.locator('.application-label .text');
  const labelCount = await labels.count();
  let filled = 0;

  for (const entry of answers) {
    if (!entry || typeof entry.question !== 'string' || typeof entry.answer !== 'string') continue;
    if (!entry.question.trim() || !entry.answer.trim()) continue;
    if (entry.question.length > 2000 || entry.answer.length > 10000) continue;

    const question = normalize(entry.question);
    const answer = normalize(entry.answer);
    if (!question || !answer || sensitiveQuestion.test(question)) continue;

    const matches: number[] = [];
    for (let i = 0; i < labelCount; i++) {
      const label = labels.nth(i);
      if (await label.isVisible() && normalize(await label.innerText()) === question) matches.push(i);
    }
    if (matches.length !== 1) continue;

    const label = labels.nth(matches[0]);
    const group = label.locator('xpath=../..');
    if (await group.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " countrySurvey ")]').count()) continue;

    const radios = group.locator('input[type="radio"]');
    const radioCount = await radios.count();
    if (radioCount) {
      if (await radios.evaluateAll((els) => els.some((el) => (el as HTMLInputElement).checked))) continue;
      const candidates: number[] = [];
      for (let i = 0; i < radioCount; i++) {
        const radio = radios.nth(i);
        const value = normalize((await radio.getAttribute('value')) ?? '');
        if (value === answer && await radio.isEnabled()) candidates.push(i);
      }
      if (candidates.length === 1) {
        await radios.nth(candidates[0]).check();
        filled++;
      }
      continue;
    }

    const selects = group.locator('select:visible');
    if (await selects.count() === 1) {
      const select = selects.first();
      if (!(await select.isEnabled()) || (await select.inputValue()).trim()) continue;
      const options = await select.locator('option').evaluateAll((els) =>
        els.map((el) => ({
          value: (el as HTMLOptionElement).value,
          label: (el.textContent ?? '').trim()
        }))
      );
      const candidates = options.filter((option) =>
        normalize(option.label) === answer || normalize(option.value) === answer
      );
      if (candidates.length === 1) {
        await select.selectOption(candidates[0].value);
        filled++;
      }
      continue;
    }

    const inputs = group.locator('textarea:visible,input[type="text"]:visible');
    if (await inputs.count() !== 1) continue;
    const input = inputs.first();
    if (!(await input.isEnabled()) || (await input.inputValue()).trim()) continue;
    await input.fill(entry.answer);
    filled++;
  }

  return filled;
}

const ownerDecisionQuestion =
  /\b(?:work authori[sz]ation|(?:legally )?authori[sz]ed to work|eligible to work|work permit|right to work|visa|immigration|sponsorship|citizenship|nationality|salary|compensation|pay expectation|notice period|start date|availability|criminal record|background check|consent|agree to|gender|sex(?:ual)? orientation|race|ethnic(?:ity)?|hispanic|latino|transgender|veteran|armed forces|disabilit(?:y|ies)|pronouns?|date of birth|marital status|religion|national origin|age)\b/i;

export interface ContextualProfessionalAnswer {
  answer: string;
  source: 'cv' | 'profile' | 'generated' | 'jobpilot-generated';
  confidence: 'high' | 'medium';
}

/**
 * Generate only general professional narratives that can be grounded in the selected CV/profile.
 * Legal, eligibility, compensation, availability, consent and demographic questions are never guessed.
 */
export function contextualProfessionalAnswer(
  question: string,
  context: ProfessionalContext
): ContextualProfessionalAnswer | undefined {
  const q = normalize(question);
  if (!q || q.length > 500 || ownerDecisionQuestion.test(q) || sensitiveQuestion.test(q)) return undefined;

  const summary = context.summary.trim();
  const skills = context.skills.filter(Boolean).slice(0, 7);
  const tools = context.tools.filter(Boolean).slice(0, 8);
  const languages = context.languages.filter((item) => item.name && item.level);
  const experiences = context.experiences.filter((item) => item.role && item.bullets.length);
  const bullets = experiences.flatMap((item) => item.bullets).filter(Boolean);
  const role = context.targetRole.trim() || 'this role';
  const company = context.company.trim() || 'your organisation';

  // A general software list is not evidence for a question about AI use.
  if (/\b(?:ai|artificial intelligence|llms?|generative ai)\b/.test(q) && /tools|workflow|use|using/.test(q)) {
    const ai = /\b(?:ai|artificial intelligence|llms?|chatgpt|openai|copilot|claude|gemini|perplexity|midjourney)\b/i;
    const evidence = bullets.filter(item => ai.test(item)).slice(0, 2);
    const names = context.tools.filter(item => ai.test(item));
    if (evidence.length) return { answer: evidence.join(' '), source: 'cv', confidence: 'high' };
    if (names.length && !/how|example|impact|change/.test(q)) {
      return { answer: names.join(', '), source: 'cv', confidence: 'medium' };
    }
    return undefined;
  }

  if (/tell us about yourself|introduce yourself|professional summary|about you/.test(q)) {
    if (summary) return { answer: summary, source: 'cv', confidence: 'high' };
  }

  if (/why (?:are you interested|do you want|would you like)|what interests you|motivation|why this (?:role|position|company|organisation)/.test(q)) {
    const evidence = skills.length ? ` My relevant strengths include ${skills.slice(0, 4).join(', ')}.` : '';
    return {
      answer: `I am interested in the ${role} opportunity at ${company} because it aligns with my experience in education, information design and creating clear, useful learning experiences. I enjoy turning complex information into practical experiences that help people make progress, and I bring a structured, learner-centred approach that I refine through feedback.${evidence}`,
      source: 'jobpilot-generated',
      confidence: 'medium'
    };
  }

  if (/what (?:are|would you say are) your (?:key )?strengths|what can you bring|key skills|core competencies|skill set/.test(q)) {
    if (skills.length) return { answer: skills.join(', '), source: 'cv', confidence: 'high' };
    if (summary) return { answer: summary, source: 'cv', confidence: 'medium' };
  }

  if (/learning experience|instructional design|learning design|learning approach|design learning|learning solution/.test(q)) {
    const evidence = bullets.find((item) => /learner journey|onboarding|learning pathway|reusable content|learner-centred|learner-centered/i.test(item));
    if (evidence) {
      return {
        answer: `My approach is learner-centred: I first clarify what people need to understand or do, then structure the information into clear content, practical learning pathways and useful onboarding resources. I use feedback and observed points of confusion to refine the experience. ${evidence}`,
        source: 'cv',
        confidence: 'high'
      };
    }
    if (summary) return { answer: summary, source: 'cv', confidence: 'medium' };
  }

  if (/feedback|continuous improvement|improve your work|respond to critique/.test(q)) {
    const evidence = bullets.find((item) => /feedback|continuous improvement|refin/i.test(item));
    if (evidence) {
      return {
        answer: `I treat feedback as evidence about where an experience is clear and where it needs improvement. I look for recurring questions or friction, refine the content or structure, and check whether the change makes the next step easier. ${evidence}`,
        source: 'cv',
        confidence: 'high'
      };
    }
    return {
      answer: 'I use feedback to identify what is unclear, prioritise the most useful improvement, and refine the work in a focused cycle. I prefer practical feedback tied to the learner or user outcome.',
      source: 'generated',
      confidence: 'medium'
    };
  }

  if (/tools|software|platforms|applications do you use|which tools/.test(q)) {
    if (tools.length) return { answer: tools.join(', '), source: 'cv', confidence: 'high' };
  }

  if (/languages|which languages|language proficiency/.test(q)) {
    if (languages.length) return { answer: languages.map((item) => `${item.name}: ${item.level}`).join('; '), source: 'cv', confidence: 'high' };
  }

  if (/education|academic background|degree|university/.test(q)) {
    if (context.education.length) {
      return {
        answer: context.education.map((item) => [item.degree, item.institution, item.period].filter(Boolean).join(' — ')).join('; '),
        source: 'cv',
        confidence: 'high'
      };
    }
  }

  if (/portfolio|work samples|examples of your work/.test(q)) {
    const links = [context.portfolio, context.linkedin].filter((value) => /^https:\/\//i.test(value));
    if (links.length) return { answer: links.join('\n'), source: 'profile', confidence: 'high' };
  }

  if (/collaborat|teamwork|work with stakeholders|cross-functional/.test(q)) {
    const evidence = bullets.find((item) => /professionals|classes|learners|stakeholder|team/i.test(item));
    if (evidence) {
      return {
        answer: `I make the goal, audience and next steps explicit, share work in a form that others can respond to, and adapt communication to the people involved. My experience includes working with individual learners, classes and professionals. ${evidence}`,
        source: 'cv',
        confidence: 'medium'
      };
    }
  }

  if (/problem.?solv|approach to challenges|complex information|make information clear/.test(q)) {
    return {
      answer: 'I start by clarifying the actual need and the decision or task the person must complete. I then break the information into a clear structure, use practical examples, and refine the result based on feedback rather than adding complexity.',
      source: 'generated',
      confidence: 'medium'
    };
  }

  if (/what motivates you|what drives you/.test(q)) {
    return {
      answer: 'I am motivated by helping people understand information that initially feels complex and turning that understanding into confident action. Education, language learning and information design have all given me opportunities to do that.',
      source: 'generated',
      confidence: 'medium'
    };
  }

  return undefined;
}

/** Fill only empty, visible long-form text fields whose question has a safe contextual answer. */
export async function fillContextualProfessionalAnswers(
  scope: Locator,
  context: ProfessionalContext
): Promise<{ question: string; answer: string; source: ContextualProfessionalAnswer['source']; confidence: ContextualProfessionalAnswer['confidence'] }[]> {
  const fields = scope.locator('textarea:visible');
  const count = await fields.count().catch(() => 0);
  const filled: { question: string; answer: string; source: ContextualProfessionalAnswer['source']; confidence: ContextualProfessionalAnswer['confidence'] }[] = [];
  for (let index = 0; index < count; index += 1) {
    const field = fields.nth(index);
    if (!(await field.isEnabled().catch(() => false))) continue;
    if ((await field.inputValue().catch(() => '')).trim()) continue;

    const id = await field.getAttribute('id').catch(() => null);
    const aria = await field.getAttribute('aria-label').catch(() => null);
    const labelledBy = await field.getAttribute('aria-labelledby').catch(() => null);
    const placeholder = await field.getAttribute('placeholder').catch(() => null);
    let label = '';
    if (id) label = await scope.locator(`label[for="${id.replace(/["\\\\]/g, '')}"]`).first().innerText().catch(() => '');
    if (!label && labelledBy) {
      label = await scope.locator(`#${labelledBy.split(/\\s+/).map((part) => part.replace(/[^a-zA-Z0-9_-]/g, '')).join(', #')}`).allInnerTexts().then((items) => items.join(' ')).catch(() => '');
    }
    if (!label) label = aria || placeholder || await field.locator('xpath=..').innerText().catch(() => '');
    label = label.trim();
    if (!label || label.length > 500) continue;
    const result = contextualProfessionalAnswer(label, context);
    if (!result) continue;
    await field.fill(result.answer).catch(() => {});
    if ((await field.inputValue().catch(() => '')).trim() === result.answer) {
      filled.push({ question: label, answer: result.answer, source: result.source, confidence: result.confidence });
    }
  }
  return filled;
}
