import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Copy, Download, FileDown } from 'lucide-react';
import { useStore } from '../store/useStore';
import { buildQuestionBank, buildStarStories, interviewScriptMarkdown, QUESTIONS_TO_ASK } from '../lib/interview';
import { copyText, downloadText, escapeHtml, savePdf } from '../lib/export';
import { toast } from '../components/Toast';
import type { StarStory } from '../types';

export function Interview() {
  const [params, setParams] = useSearchParams();
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const getPrep = useStore((state) => state.getPrep);
  const updatePrep = useStore((state) => state.updatePrep);

  const jobId = params.get('job') ?? jobs[0]?.id ?? '';
  const job = jobs.find((item) => item.id === jobId);
  const prep = getPrep(jobId);
  const [tab, setTab] = useState<'questions' | 'stories' | 'ask' | 'script'>('questions');
  const [openQuestion, setOpenQuestion] = useState<string | null>(null);

  const questions = useMemo(() => (job ? buildQuestionBank(job) : []), [job]);
  const defaultStories = useMemo(() => (job ? buildStarStories(job, profile) : []), [job, profile]);
  const stories = prep.stories.length ? prep.stories : defaultStories;

  useEffect(() => {
    if (jobId && !prep.stories.length && defaultStories.length) {
      updatePrep(jobId, { stories: defaultStories });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, defaultStories.length]);

  const questionsToAsk = prep.questionsToAsk.length ? prep.questionsToAsk : QUESTIONS_TO_ASK;

  const script = useMemo(
    () => (job ? interviewScriptMarkdown(job, questions, stories, questionsToAsk) : ''),
    [job, questions, stories, questionsToAsk]
  );

  function updateStory(id: string, patch: Partial<StarStory>) {
    updatePrep(jobId, { stories: stories.map((story) => (story.id === id ? { ...story, ...patch } : story)) });
  }

  async function saveScriptPdf() {
    if (!job) return;
    const html = `<h1>Interview script</h1><div class="meta">${escapeHtml(job.title)} · ${escapeHtml(job.company)}</div>${script
      .split('\n')
      .map((line) => {
        if (line.startsWith('### ')) return `<h2>${escapeHtml(line.slice(4))}</h2>`;
        if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`;
        if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`;
        if (line.startsWith('- ')) return `<p>• ${escapeHtml(line.slice(2))}</p>`;
        if (line.trim().startsWith('*')) return `<p><em>${escapeHtml(line.replace(/\*/g, ''))}</em></p>`;
        return line.trim() ? `<p>${escapeHtml(line)}</p>` : '';
      })
      .join('')}`;
    try {
      await savePdf(`Interview script — ${job.company}`, html, `Interview script — ${job.company}.pdf`);
      toast('Interview script saved as PDF');
    } catch {
      toast('Could not create the PDF in this browser');
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">06 · Interview desk</div>
          <h1 className="page-title">
            Rehearse the truth, <em>not a script.</em>
          </h1>
          <p className="page-lede">
            Role-specific questions, a STAR builder that draws on your own projects, and the questions worth asking
            them. Save a one-page PDF and take it into the call.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(script).then(() => toast('Script copied'))} disabled={!job}>
            <Copy size={14} /> Copy script
          </button>
          <button className="btn btn-ghost" onClick={() => downloadText('interview-script.md', script, 'text/markdown')} disabled={!job}>
            <Download size={14} /> Markdown
          </button>
          <button className="btn" onClick={saveScriptPdf} disabled={!job}>
            <FileDown size={14} /> Save PDF
          </button>
        </div>
      </header>

      <div className="filter-bar">
        <select className="select" value={jobId} onChange={(event) => setParams({ job: event.target.value })} aria-label="Select job">
          <option value="">Select a role…</option>
          {jobs.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} — {item.company}
            </option>
          ))}
        </select>
      </div>

      {!job ? (
        <div className="empty">
          <div className="empty-mark">06</div>
          <h3 className="empty-title">Choose the role you are preparing for</h3>
          <p className="empty-text">The question bank adapts to the competencies in the posting.</p>
        </div>
      ) : (
        <>
          <div className="tabs">
            <button className={`tab ${tab === 'questions' ? 'on' : ''}`} onClick={() => setTab('questions')}>
              Questions ({questions.length})
            </button>
            <button className={`tab ${tab === 'stories' ? 'on' : ''}`} onClick={() => setTab('stories')}>
              STAR stories
            </button>
            <button className={`tab ${tab === 'ask' ? 'on' : ''}`} onClick={() => setTab('ask')}>
              Ask them
            </button>
            <button className={`tab ${tab === 'script' ? 'on' : ''}`} onClick={() => setTab('script')}>
              Printable script
            </button>
          </div>

          {tab === 'questions' ? (
            <div className="stack">
              {questions.map((question) => (
                <div key={question.id} className="card card-pad">
                  <button className="row-between" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenQuestion(openQuestion === question.id ? null : question.id)}>
                    <div>
                      <div className="mono mb-16">{question.category}</div>
                      <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, lineHeight: 1.2 }}>{question.question}</div>
                    </div>
                    <span className="mono">{openQuestion === question.id ? '−' : '+'}</span>
                  </button>
                  {openQuestion === question.id ? (
                    <div className="mt-16" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                      <p className="small muted mb-16">
                        <strong>Why they ask:</strong> {question.why}
                      </p>
                      <p className="small">
                        <strong>Preparation cue:</strong> {question.hint}
                      </p>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'stories' ? (
            <div className="stack">
              <p className="hint">
                Keep each story to two minutes. Situation and task are context; the action is what they are buying;
                the result is what makes it credible. Use real projects from the CV.
              </p>
              {stories.map((story) => (
                <div key={story.id} className="card card-pad">
                  <h3 className="card-title mb-16">{story.question}</h3>
                  <div className="star-grid">
                    {(['situation', 'task', 'action', 'result'] as const).map((field) => (
                      <div key={field} className="field">
                        <label>{field}</label>
                        <textarea
                          className="textarea"
                          rows={4}
                          value={story[field]}
                          onChange={(event) => updateStory(story.id, { [field]: event.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'ask' ? (
            <div className="split">
              <div className="stack">
                {questionsToAsk.map((question, index) => (
                  <div key={question} className="card card-pad row" style={{ gap: 14, alignItems: 'flex-start' }}>
                    <span className="mono" style={{ paddingTop: 3 }}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="small">{question}</span>
                  </div>
                ))}
              </div>
              <aside className="detail-aside">
                <div className="card card-pad">
                  <div className="mono mb-16">Add your own</div>
                  <textarea
                    className="textarea"
                    rows={6}
                    placeholder="One question per line"
                    value={prep.questionsToAsk.join('\n')}
                    onChange={(event) =>
                      updatePrep(jobId, {
                        questionsToAsk: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean)
                      })
                    }
                  />
                  <p className="hint mt-8">Leave blank to use the default set. Anything you type replaces it.</p>
                </div>
              </aside>
            </div>
          ) : null}

          {tab === 'script' ? (
            <div className="doc">{script}</div>
          ) : null}
        </>
      )}
    </div>
  );
}
