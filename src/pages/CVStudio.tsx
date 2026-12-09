import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, FileDown, Upload, Wand2 } from 'lucide-react';
import { useStore, rescoreAll } from '../store/useStore';
import { tailorCV, gapAdvice } from '../lib/tailoring';
import { copyText, downloadDataUrl, downloadText, escapeHtml, openDataUrlForPrint, savePdf } from '../lib/export';
import { toast } from '../components/Toast';
import { extractPdfText } from '../lib/pdf';
import type { CVCategory, Experience, Profile, TailoredBullet } from '../types';

export function CVStudio() {
  const [params, setParams] = useSearchParams();
  const profile = useStore((state) => state.profile);
  const jobs = useStore((state) => state.jobs);
  const cvs = useStore((state) => state.cvs);
  const updateProfile = useStore((state) => state.updateProfile);
  const updateCv = useStore((state) => state.updateCv);
  const upsertCv = useStore((state) => state.upsertCv);
  const updateJob = useStore((state) => state.updateJob);
  const saveTailored = useStore((state) => state.saveTailored);

  const [tab, setTab] = useState<'master' | 'tailor'>('master');
  const [draft, setDraft] = useState<Profile>(profile);
  const [dirty, setDirty] = useState(false);
  const [saveFromCv, setSaveFromCv] = useState<string | null>(null); // CV id to save PDF from

  const jobId = params.get('job') ?? jobs[0]?.id ?? '';
  const job = jobs.find((item) => item.id === jobId);
  const [summary, setSummary] = useState('');
  const [bullets, setBullets] = useState<TailoredBullet[]>([]);
  const [generated, setGenerated] = useState(false);

  const selectedCvId = job?.selectedCvId ?? cvs.find((cv) => cv.defaultForCategories.includes('lxd'))?.id;
  const selectedCv = cvs.find((cv) => cv.id === selectedCvId);
  const tailoringProfile = selectedCv?.profile ?? profile;
  const result = useMemo(() => (job ? tailorCV(job, tailoringProfile) : undefined), [job, tailoringProfile]);

  useEffect(() => {
    setDraft(selectedCv?.profile ?? profile);
  }, [profile, selectedCv]);

  useEffect(() => {
    if (jobId) setTab('tailor');
  }, [jobId]);

  function patch(patchValue: Partial<Profile>) {
    setDraft((current) => ({ ...current, ...patchValue }));
    setDirty(true);
  }

  function saveMaster() {
    if (selectedCv) updateCv(selectedCv.id, { profile: draft });
    updateProfile(draft);
    setDirty(false);
    setTimeout(rescoreAll, 50);
    toast('Master CV saved and all scores refreshed');
  }

  async function uploadCv(file: File) {
    const category = window.prompt('Category: lxd, instructional-design, teacher, language-ability or general', 'lxd') as CVCategory | null;
    if (!category) return;
    let extractedText = '';
    try { extractedText = file.type === 'application/pdf' ? await extractPdfText(file) : await file.text(); } catch { toast('CV added, but text extraction was not available'); }
    const localDataUrl = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : ''); reader.onerror = () => resolve(''); reader.readAsDataURL(file); });
    const now = new Date().toISOString();
    upsertCv({ id: `cv:${Date.now()}`, label: file.name, category, fileName: file.name, mimeType: file.type, size: file.size, localDataUrl, extractedText, profile, active: true, defaultForCategories: [category], createdAt: now, updatedAt: now });
    toast(`${file.name} added to CV library`);
  }

  function generate() {
    if (!result) return;
    setSummary(result.summary);
    setBullets(result.bullets);
    setGenerated(true);
    toast('Tailored draft generated — edit anything that does not sound like you');
  }

  function commitTailoring() {
    if (!job) return;
    saveTailored(job.id, summary, bullets);
    toast('Tailoring saved to this job');
  }

  function cvText(): string {
    const p = draft;
    const lines = [
      p.name,
      p.headline,
      [p.location, p.email, p.phone].filter(Boolean).join(' · '),
      [p.linkedin, p.portfolio].filter(Boolean).join(' · '),
      '',
      'PROFILE',
      summary || p.summary,
      '',
      'EXPERIENCE'
    ];
    for (const experience of p.experiences) {
      const chosen = generated ? bullets.filter((bullet) => bullet.experienceId === experience.id) : [];
      lines.push(`${experience.role} — ${experience.organisation} (${experience.period})`);
      const bulletTexts = chosen.length ? chosen.map((bullet) => bullet.text) : experience.bullets;
      for (const bullet of bulletTexts) lines.push(`• ${bullet}`);
      lines.push('');
    }
    lines.push('SKILLS', p.skills.join(' · '), '', 'TOOLS', p.tools.join(' · '), '', 'LANGUAGES', p.languages.map((l) => `${l.name} (${l.level})`).join(' · '), '', 'EDUCATION');
    for (const education of p.education) lines.push(`${education.degree} — ${education.institution} (${education.period})`);
    if (p.certifications.length) lines.push('', 'CERTIFICATIONS', ...p.certifications);
    return lines.join('\n');
  }

  async function saveCvPdf() {
    // Use the selected CV's profile if one is selected, otherwise use the draft
    const profileToSave = cvs.find((cv) => cv.id === saveFromCv)?.profile ?? draft;
    const p = profileToSave;
    const html = `
      <div class="cv-page">
        <header class="cv-header">
          <div><h1>${escapeHtml(p.name)}</h1><div class="cv-headline">${escapeHtml(p.headline)}</div></div>
          <div class="cv-contact">${[p.location, p.email, p.phone].filter(Boolean).map(escapeHtml).join('<br>')}</div>
        </header>
        <div class="cv-columns">
          <main class="cv-main">
            <h2>Professional profile</h2><p>${escapeHtml(p.summary)}</p>
            <h2>Professional experience</h2>
            ${p.experiences.map((experience) => {
              const chosen = generated ? bullets.filter((bullet) => bullet.experienceId === experience.id) : [];
              const list = (chosen.length ? chosen.map((bullet) => bullet.text) : experience.bullets).map((text) => `<li>${escapeHtml(text)}</li>`).join('');
              return `<div class="cv-role"><strong>${escapeHtml(experience.role)}</strong><br><span class="cv-period">${escapeHtml(experience.period)} · ${escapeHtml(experience.location)}</span><ul>${list}</ul></div>`;
            }).join('')}
            <h2>Education</h2>${p.education.map((education) => `<p>${escapeHtml(education.period)}<br>${escapeHtml(education.institution)} — ${escapeHtml(education.degree)}</p>`).join('')}
          </main>
          <aside class="cv-side">
            <h2>Online</h2><p>${[p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((item) => item.trim()) : [])].filter(Boolean).map(escapeHtml).join('<br>')}</p>
            <h2>Core skills</h2><ul>${p.skills.map((skill) => `<li>${escapeHtml(skill)}</li>`).join('')}</ul>
            <h2>Digital tools</h2><ul>${p.tools.map((tool) => `<li>${escapeHtml(tool)}</li>`).join('')}</ul>
            <h2>Languages</h2><ul>${p.languages.map((language) => `<li>${escapeHtml(language.name)} — ${escapeHtml(language.level)}</li>`).join('')}</ul>
            ${p.certifications.length ? `<h2>Certification</h2><ul>${p.certifications.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
          </aside>
        </div>
      </div>
    `;
    const selected = cvs.find((cv) => cv.id === saveFromCv);
    const filename = (selected?.label || `${p.name} — CV`).replace(/\.pdf$/i, '') + '.pdf';
    try {
      await savePdf(filename.replace(/\.pdf$/i, ''), html, filename);
      toast('CV saved as PDF');
    } catch {
      toast('Could not create the PDF in this browser');
    }
  }

  function downloadOriginalCv(cv: typeof cvs[number]) {
    if (!cv.localDataUrl) {
      toast('The original upload is not available in this browser');
      return;
    }
    downloadDataUrl(cv.fileName ?? cv.label, cv.localDataUrl);
    toast('Original CV downloaded without conversion');
  }

  function printOriginalCv(cv: typeof cvs[number]) {
    if (!cv.localDataUrl) {
      toast('The original upload is not available in this browser');
      return;
    }
    if (openDataUrlForPrint(cv.fileName ?? cv.label, cv.localDataUrl)) {
      toast('Original CV opened at full fidelity — use the PDF viewer print action');
    } else {
      toast('The browser blocked the original CV window; use Download original instead');
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">04 · CV studio</div>
          <h1 className="page-title">
            Tailor the story, <em>not the facts.</em>
          </h1>
          <p className="page-lede">
            One master CV, kept honest. For each role, the studio reorders and re-emphasises the bullets that already
            exist — it never invents experience. You edit the result before anything is sent.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(cvText()).then(() => toast('CV copied'))}>
            <Copy size={14} /> Copy
          </button>
          {cvs.length > 1 ? (
            <select className="select" value={saveFromCv ?? ''} onChange={(event) => setSaveFromCv(event.target.value || null)} title="Select CV to save">
              <option value="">From master CV</option>
              {cvs.map((cv) => (
                <option key={cv.id} value={cv.id}>{cv.label}</option>
              ))}
            </select>
          ) : null}
          <button className="btn btn-ghost" onClick={saveCvPdf}>
            <FileDown size={14} /> Save profile PDF
          </button>
          {cvs.find((cv) => cv.id === saveFromCv)?.localDataUrl ? (
            <><button className="btn btn-ghost" onClick={() => printOriginalCv(cvs.find((cv) => cv.id === saveFromCv)!)}>
              <FileDown size={14} /> Print original
            </button><button className="btn btn-ghost" onClick={() => downloadOriginalCv(cvs.find((cv) => cv.id === saveFromCv)!)}>
              <FileDown size={14} /> Download original
            </button></>
          ) : null}
          <button className="btn" onClick={saveMaster} disabled={!dirty}>
            <Check size={14} /> Save master
          </button>
        </div>
      </header>

      <div className="tabs">
        <button className={`tab ${tab === 'master' ? 'on' : ''}`} onClick={() => setTab('master')}>
          Master CV
        </button>
        <button className={`tab ${tab === 'tailor' ? 'on' : ''}`} onClick={() => setTab('tailor')}>
          Tailor to a role
        </button>
      </div>

      {tab === 'master' ? (
        <div className="split">
          <div className="stack">
            <div className="card card-pad">
              <div className="section-head"><span className="section-num">00</span><h2 className="section-title">CV library</h2><span className="section-rule" /></div>
              <p className="hint mb-16">Upload separate CVs for LXD, instructional design, teaching and language roles. Files stay in this browser.</p>
              <input id="cv-upload" className="hidden" type="file" accept=".pdf,.doc,.docx,.txt" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadCv(file); event.currentTarget.value = ''; }} />
              <div className="stack-sm mb-16">
                {cvs.map((cv) => <div key={cv.id} className="row-between small"><span><strong>{cv.label}</strong><br /><span className="hint">{cv.category} · {cv.fileName ?? 'profile data'}</span></span><span className="row"><label className="row small"><input type="checkbox" checked={cv.active} onChange={(event) => updateCv(cv.id, { active: event.target.checked })} /> Active</label>{cv.localDataUrl ? <button className="btn btn-ghost btn-sm" onClick={() => downloadOriginalCv(cv)}><FileDown size={12} /> Original</button> : null}</span></div>)}
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => document.getElementById('cv-upload')?.click()}><Upload size={13} /> Upload another CV</button>
            </div>
            <div className="card card-pad">
              <div className="section-head">
                <span className="section-num">01</span>
                <h2 className="section-title">Identity</h2>
                <span className="section-rule" />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Name</label>
                  <input className="input" value={draft.name} onChange={(event) => patch({ name: event.target.value })} />
                </div>
                <div className="field">
                  <label>Headline</label>
                  <input className="input" value={draft.headline} onChange={(event) => patch({ headline: event.target.value })} />
                </div>
                <div className="field">
                  <label>Email</label>
                  <input className="input" value={draft.email} onChange={(event) => patch({ email: event.target.value })} />
                </div>
                <div className="field">
                  <label>Phone</label>
                  <input className="input" value={draft.phone} onChange={(event) => patch({ phone: event.target.value })} />
                </div>
                <div className="field">
                  <label>Location</label>
                  <input className="input" value={draft.location} onChange={(event) => patch({ location: event.target.value })} />
                </div>
                <div className="field">
                  <label>LinkedIn</label>
                  <input className="input" value={draft.linkedin} onChange={(event) => patch({ linkedin: event.target.value })} />
                </div>
                <div className="field">
                  <label>Portfolio</label>
                  <input className="input" value={draft.portfolio} onChange={(event) => patch({ portfolio: event.target.value })} />
                </div>
                <div className="field">
                  <label>Timezone</label>
                  <input className="input" value={draft.timezone} onChange={(event) => patch({ timezone: event.target.value })} />
                </div>
                <div className="field span-2">
                  <label>Professional profile</label>
                  <textarea className="textarea" rows={4} value={draft.summary} onChange={(event) => patch({ summary: event.target.value })} />
                </div>
                <div className="field span-2">
                  <label>Skills (one per line)</label>
                  <textarea
                    className="textarea"
                    rows={6}
                    value={draft.skills.join('\n')}
                    onChange={(event) => patch({ skills: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })}
                  />
                </div>
                <div className="field">
                  <label>Tools (one per line)</label>
                  <textarea
                    className="textarea"
                    rows={4}
                    value={draft.tools.join('\n')}
                    onChange={(event) => patch({ tools: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })}
                  />
                </div>
                <div className="field">
                  <label>Languages (Name: Level)</label>
                  <textarea
                    className="textarea"
                    rows={4}
                    value={draft.languages.map((language) => `${language.name}: ${language.level}`).join('\n')}
                    onChange={(event) =>
                      patch({
                        languages: event.target.value
                          .split('\n')
                          .map((line) => line.split(':'))
                          .filter((parts) => parts[0]?.trim())
                          .map((parts) => ({ name: parts[0].trim(), level: (parts[1] ?? '').trim() }))
                      })
                    }
                  />
                </div>
                <div className="field span-2">
                  <label>Target titles (one per line)</label>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={draft.targetTitles.join('\n')}
                    onChange={(event) => patch({ targetTitles: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })}
                  />
                </div>
              </div>
            </div>

            <div className="card card-pad">
              <div className="section-head">
                <span className="section-num">02</span>
                <h2 className="section-title">Experience</h2>
                <span className="section-rule" />
                <button
                  className="section-link"
                  onClick={() =>
                    patch({
                      experiences: [
                        ...draft.experiences,
                        { id: `exp-${Date.now()}`, role: '', organisation: '', period: '', location: '', bullets: [] } as Experience
                      ]
                    })
                  }
                >
                  Add role
                </button>
              </div>
              <div className="stack">
                {draft.experiences.map((experience, index) => (
                  <div key={experience.id} className="card card-pad" style={{ background: 'var(--paper)' }}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Role</label>
                        <input
                          className="input"
                          value={experience.role}
                          onChange={(event) => {
                            const experiences = [...draft.experiences];
                            experiences[index] = { ...experience, role: event.target.value };
                            patch({ experiences });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Organisation</label>
                        <input
                          className="input"
                          value={experience.organisation}
                          onChange={(event) => {
                            const experiences = [...draft.experiences];
                            experiences[index] = { ...experience, organisation: event.target.value };
                            patch({ experiences });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Period</label>
                        <input
                          className="input"
                          value={experience.period}
                          onChange={(event) => {
                            const experiences = [...draft.experiences];
                            experiences[index] = { ...experience, period: event.target.value };
                            patch({ experiences });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Location</label>
                        <input
                          className="input"
                          value={experience.location}
                          onChange={(event) => {
                            const experiences = [...draft.experiences];
                            experiences[index] = { ...experience, location: event.target.value };
                            patch({ experiences });
                          }}
                        />
                      </div>
                      <div className="field span-2">
                        <label>Bullets (one per line)</label>
                        <textarea
                          className="textarea"
                          rows={6}
                          value={experience.bullets.join('\n')}
                          onChange={(event) => {
                            const experiences = [...draft.experiences];
                            experiences[index] = { ...experience, bullets: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean) };
                            patch({ experiences });
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <aside className="detail-aside">
            <div className="card card-pad">
              <div className="mono mb-16">Profile completeness</div>
              <p className="small mb-16">
                {draft.summary ? 'Profile written' : 'Add a professional profile'} · {draft.experiences.length} roles ·{' '}
                {draft.skills.length} skills · {draft.tools.length} tools
              </p>
              <p className="hint">
                Your CV is stored in this browser only. Export a JSON backup from Settings before changing devices.
              </p>
              <button className="btn btn-ghost btn-sm mt-16" onClick={() => downloadText('gmp-master-cv.txt', cvText())}>
                <FileDown size={13} /> Download CV text
              </button>
            </div>
          </aside>
        </div>
      ) : (
        <div>
          <div className="filter-bar">
            <select
              className="select"
              value={jobId}
              onChange={(event) => setParams({ job: event.target.value })}
              aria-label="Select job"
            >
              <option value="">Select a role…</option>
              {jobs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.company}
                </option>
              ))}
            </select>
            {job ? <select className="select" value={job.selectedCvId ?? selectedCvId ?? ''} onChange={(event) => updateJob(job.id, { selectedCvId: event.target.value || undefined })} aria-label="Master CV for this job">
              <option value="">Select master CV…</option>
              {cvs.filter((cv) => cv.active).map((cv) => <option key={cv.id} value={cv.id}>{cv.label} · {cv.category}</option>)}
            </select> : null}
            <button className="btn" onClick={generate} disabled={!job}>
              <Wand2 size={14} /> Generate tailoring
            </button>
            {generated ? (
              <button className="btn btn-ghost" onClick={commitTailoring}>
                <Check size={14} /> Save to job
              </button>
            ) : null}
          </div>

          {!job ? (
            <div className="empty">
              <div className="empty-mark">04</div>
              <h3 className="empty-title">Choose a role first</h3>
              <p className="empty-text">Pick a job from the feed or the selector above; the studio needs a description to tailor against.</p>
            </div>
          ) : !generated ? (
            <div className="split">
              <div className="card card-pad">
                <div className="mono mb-16">What will change</div>
                <h3 className="card-title mb-16">{job.title}</h3>
                <p className="small muted mb-16">{job.company}</p>
                <div className="stack-sm">
                  <div className="row-between small">
                    <span className="muted">Recognised competencies in the posting</span>
                    <span className="mono">{result?.matched.length ?? 0} matched / {(result?.missing.length ?? 0) + (result?.matched.length ?? 0)}</span>
                  </div>
                  <div className="tags">
                    {result?.matched.map((label) => (
                      <span key={label} className="tag matched">
                        {label}
                      </span>
                    ))}
                  </div>
                  {result?.missing.length ? (
                    <>
                      <div className="hint mt-16">Gaps the letter should address honestly</div>
                      <div className="tags">
                        {result.missing.map((label) => (
                          <span key={label} className="tag missing">
                            {label}
                          </span>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
                <button className="btn mt-24" onClick={generate}>
                  <Wand2 size={14} /> Generate tailored draft
                </button>
              </div>
              <div className="card card-pad">
                <div className="mono mb-16">How the tailoring works</div>
                <p className="small muted">
                  The engine reads the posting, extracts the competencies you already evidence, and ranks your existing
                  bullets by relevance. It rewrites the summary and the bullet order — never the facts. You approve the
                  final text.
                </p>
              </div>
            </div>
          ) : (
            <div className="split">
              <div>
                <div className="section-head">
                  <span className="section-num">01</span>
                  <h2 className="section-title">Tailored profile</h2>
                  <span className="section-rule" />
                </div>
                <textarea className="textarea" rows={7} value={summary} onChange={(event) => setSummary(event.target.value)} />

                <div className="section-head mt-24">
                  <span className="section-num">02</span>
                  <h2 className="section-title">Selected bullets</h2>
                  <span className="section-rule" />
                </div>
                <div className="stack">
                  {bullets.map((bullet) => (
                    <div key={bullet.id} className="card card-pad">
                      <div className="mono mb-16">{bullet.role}</div>
                      <textarea
                        className="textarea"
                        rows={3}
                        value={bullet.text}
                        onChange={(event) =>
                          setBullets((current) => current.map((item) => (item.id === bullet.id ? { ...item, text: event.target.value } : item)))
                        }
                      />
                      <div className="tags mt-16">
                        {bullet.matchedKeywords.map((keyword) => (
                          <span key={keyword} className="tag matched">
                            {keyword}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <aside className="detail-aside">
                <div className="card card-pad">
                  <div className="mono mb-16">Gap advice</div>
                  {result?.missing.length ? (
                    <ul className="stack-sm">
                      {gapAdvice(result.missing).map((advice) => (
                        <li key={advice} className="small muted">
                          — {advice}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="small muted">No competency gaps detected in the posting. Lead with the strongest evidence.</p>
                  )}
                </div>
                <div className="card card-pad mt-16">
                  <div className="mono mb-16">Preview</div>
                  <div className="doc" style={{ padding: 20, fontSize: 12 }}>
                    <div className="doc-title" style={{ fontSize: 20 }}>
                      {draft.name}
                    </div>
                    <div className="doc-meta">{job.title} · {job.company}</div>
                    {summary}
                  </div>
                  <div className="row mt-16">
                    <button className="btn btn-ghost btn-sm" onClick={() => copyText(cvText()).then(() => toast('Tailored CV copied'))}>
                      <Copy size={12} /> Copy
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={saveCvPdf}>
                      <FileDown size={12} /> Profile PDF
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
