import assert from 'node:assert/strict';
import { chooseCvCategory } from '../src/lib/cvChoice.ts';
import { selectCV } from '../src/lib/applicationAssistant.ts';
import type { CVAsset, Job } from '../src/types/index.ts';

const pick = (title: string, description: string, tags: string[] = []) => chooseCvCategory({ title, description, tags });

// 1. A learning architect at an education nonprofit: the word "students"/"teaching" must not pull the Teacher CV.
const codepath = pick('Learning Architect', `CodePath is a nonprofit that helps students from underrepresented backgrounds break into tech. As Learning Architect you will own the learner experience for our AI and cybersecurity courses: map learner journeys, design the course structure with instructors and volunteer industry experts, and run design-thinking workshops. Our instructors teach students every week, so you will partner closely with the teaching team and our LMS owners. Remote, US time zones. ${'We value diverse backgrounds and teaching experience. '.repeat(6)}`);
assert.equal(codepath.category, 'lxd');

// 2. Classic instructional design
const id = pick('Instructional Designer', 'Design compliance e-learning in Articulate Storyline, publish SCORM packages to our LMS, write storyboards, run a needs analysis with subject matter experts and follow ADDIE.');
assert.equal(id.category, 'instructional-design');
assert.equal(id.confidence, 'high');
assert.ok(id.evidence.length > 0);

// 3. Teacher
const teacher = pick('Online English Teacher (ESL)', 'Teach one-to-one and small-group classes to students aged 8-16. TEFL or TESOL certificate required. Plan lessons and report progress to parents.');
assert.equal(teacher.category, 'teacher');
assert.equal(teacher.confidence, 'high');

// 4. LXD title that also mentions authoring tools stays LXD
assert.equal(pick('Senior Learning Experience Designer', 'Lead learner journey design. You will also build e-learning in Articulate and publish to the LMS.').category, 'lxd');

// 5. Title decides over body boilerplate: teaching mentioned everywhere, but the job is instructional design
const boilerplate = pick('Instructional Designer', `Join our edtech team. ${'Our teachers use teaching tools in the classroom with students. '.repeat(8)} You will build SCORM courses and storyboards.`);
assert.equal(boilerplate.category, 'instructional-design');

// 6. Mixed or vague posting: keep the master
const vague = pick('Learning & Development Specialist', 'Support onboarding and administer our LMS. Coordinate training calendars.');
assert.equal(vague.category, 'lxd');
assert.notEqual(vague.confidence, 'high');
assert.match(vague.reason, /master|Mixed|No strong/);
assert.equal(pick('Customer Success Manager', 'Own renewals and growth for a SaaS portfolio.').category, 'lxd', 'no role signal at all -> master');

// 7. Curriculum developer for schools: curriculum work, not classroom teaching
assert.equal(pick('Curriculum Developer', 'Develop K-12 curriculum units and assessments aligned to standards for our school partners.').category, 'instructional-design');

// 8. Language work
assert.equal(pick('Italian Translator and Localization Specialist', 'Translate and localize product content into Italian. Proofreading and linguistic QA.').category, 'language-ability');

// 9. Hard to flip: one weak keyword never moves the master
assert.equal(pick('Learning Designer', 'Create engaging learning. Some e-learning, some workshops.').category, 'lxd');

// --- selectCV picks the actual uploaded files -------------------------------------------------------
const profile = {} as any;
const cv = (id: string, category: CVAsset['category'], extra: Partial<CVAsset> = {}): CVAsset => ({ id, label: `${category} CV`, category, fileName: `${category}.pdf`, mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', active: true, defaultForCategories: [category], profile, createdAt: '', updatedAt: '', ...extra });
const cvs = [cv('cv-lxd', 'lxd', { isMaster: true }), cv('cv-id', 'instructional-design'), cv('cv-teacher', 'teacher')];
const job = (title: string, description: string): Job => ({ title, description, tags: [] } as unknown as Job);

assert.equal(selectCV(job('Learning Architect', codepath.reason), cvs).cv?.id, 'cv-lxd');
assert.equal(selectCV(job('Instructional Designer', 'SCORM, Storyline, ADDIE, storyboards for LMS e-learning.'), cvs).cv?.id, 'cv-id');
assert.equal(selectCV(job('English Teacher', 'Teach ESL classes to students. TEFL required.'), cvs).cv?.id, 'cv-teacher');

// A broad rule must not override a clear posting: rule says master, posting is clearly a teaching job
const overruled = selectCV(job('English Teacher', 'Teach ESL classes to students in the classroom. TEFL required.'), cvs, 'cv-lxd');
assert.equal(overruled.cv?.id, 'cv-teacher');
assert.match(overruled.warning ?? '', /clearly points/);
// ... but an unsure posting keeps the rule's pick
assert.equal(selectCV(job('Learning & Development Specialist', 'Support onboarding.'), cvs, 'cv-id').cv?.id, 'cv-id');
// Missing CV for the category falls back to the master and says so
const noTeacher = selectCV(job('English Teacher', 'Teach ESL classes to students in the classroom. TEFL required.'), cvs.filter((item) => item.id !== 'cv-teacher'));
assert.equal(noTeacher.cv?.id, 'cv-lxd');
assert.match(noTeacher.warning ?? '', /No teacher CV/);
// Inactive CVs are never chosen
assert.equal(selectCV(job('Instructional Designer', 'SCORM Storyline ADDIE storyboards e-learning LMS'), cvs.map((item) => (item.id === 'cv-id' ? { ...item, active: false } : item))).cv?.id, 'cv-lxd');

console.log('CV choice checks passed');
