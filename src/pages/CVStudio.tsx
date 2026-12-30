import { useDocumentGuard } from '../hooks/useDocumentGuard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, FileDown, FolderOpen, RefreshCw, ShieldCheck, Star, Trash2, Upload, Wand2 } from 'lucide-react';
import { useStore, rescoreAll } from '../store/useStore';
import { useFeedJobs } from '../hooks/useFeedJobs';
import { fitOrder } from '../lib/fitOrder';
import { documentCv, hasPostingText } from '../lib/documentCv';
import { buildTailoredCv, canTailorPdf, savedTailoringFor } from '../lib/tailoredCv';
import { localSaveFailed, waitForLocalSave } from '../lib/localWorkspace';
import { downloadBlob } from '../lib/export';
import { tailorCV, gapAdvice } from '../lib/tailoring';
import { copyText, downloadText } from '../lib/export';
import { AtsPanel } from '../components/AtsPanel';
import { connectCvFolder, disconnectCvFolder, downloadCvAsset, getConnectedFolderName, isCvFolderSupported, listCvPdfs, readCvPdf } from '../lib/cvFolder';
import { toast } from '../components/Toast';
import { ensureLato } from '../lib/lato';
import { extractPdfText } from '../lib/pdf';
import type { CVAsset, CVCategory, Experience, Profile, TailoredBullet } from '../types';

function categoryForFileName(name: string): CVCategory {
  if (/teacher|teaching/i.test(name)) return 'teacher';
  if (/languag/i.test(name)) return 'language-ability';
  if (/learning|instruct|design|ux|ui/i.test(name)) return 'lxd';
  return 'general';
}

export function CVStudio() {
  useEffect(() => { void ensureLato(); }, []);
  const [params, setParams] = useSearchParams();
  const profile = useStore((state) => state.profile);
  const jobs = useStore((state) => state.jobs);
  const cvs = useStore((state) => state.cvs);
  const updateProfile = useStore((state) => state.updateProfile);
  const updateCv = useStore((state) => state.updateCv);
  const upsertCv = useStore((state) => state.upsertCv);
  const removeCv = useStore((state) => state.removeCv);
  const updateJob = useStore((state) => state.updateJob);
  const saveTailored = useStore((state) => state.saveTailored);

  const [tab, setTab] = useState<'master' | 'tailor'>('master');
  const [draft, setDraft] = useState<Profile>(profile);
  const [dirty, setDirty] = useState(false);
  const masterEdit = useRef<{ cvId?: string }>({});
  const [saveFromCv, setSaveFromCv] = useState<string | null>(null); // CV id to save PDF from
  const [auditCvId, setAuditCvId] = useState<string | null>(null); // CV id the ATS panel is open for
  const [folderName, setFolderName] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [verifyingCvId, setVerifyingCvId] = useState<string | null>(null);
  const folderSupported = isCvFolderSupported();

  const candidates = useFeedJobs();
  const feed = useMemo(() => [...candidates].sort(fitOrder), [candidates]);
  const jobId = params.get('job') ?? '';
  const job = jobs.find((item) => item.id === jobId);
  const draftCv = useStore(s => job ? s.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`]?.cvAssetId : undefined);
  const selectedCvId = job
    ? job.selectedCvId || draftCv || documentCv(job, cvs)?.id
    : cvs.find((cv) => cv.defaultForCategories.includes('lxd'))?.id;
  const selectedCv = cvs.find((cv) => cv.id === selectedCvId);
  const tailoringProfile = selectedCv?.profile ?? profile;
  const result = useMemo(() => job && hasPostingText(job) && canTailorPdf(selectedCv, cvs)
    ? tailorCV(job, tailoringProfile) : undefined, [job, tailoringProfile, selectedCv, cvs]);

  // Untouched forms follow incoming sync. In-progress edits stay with their
  // original role and CV even if another tab changes the selection.
  const key = JSON.stringify([job?.id, selectedCvId]);
  type Changes = { summary: string; bullets: TailoredBullet[] };
  const [edits, setEdits] = useState<Record<string, Changes>>({});
  const [generatedFor, setGeneratedFor] = useState('');
  const edit = edits[key];
  const saved = job && selectedCv ? savedTailoringFor(job, selectedCv) : {};
  const hasSaved = !!(saved.tailoredSummary || saved.tailoredBullets?.length);
  const generated = !!edit || hasSaved || (!!result && (generatedFor === key || params.get('tailor') === '1'));
  const summary = edit?.summary ?? saved.tailoredSummary ?? result?.summary ?? '';
  const bullets = edit?.bullets ?? saved.tailoredBullets ?? result?.bullets ?? [];
  const unsaved = dirty || Object.keys(edits).length > 0;
  function changeTailoring(values: Changes) {
    setEdits(current => ({ ...current, [key]: values }));
  }
  function forgetEdit() {
    setEdits(current => {
      if (!edit || current[key] !== edit) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  function confirmSwitch() {
    if ((dirty || edit) && !window.confirm('Discard unsaved CV edits and change selection?')) return false;
    forgetEdit();
    setDirty(false);
    return true;
  }
  useDocumentGuard(unsaved, 'Discard unsaved CV edits?');

  // The ATS auditor belongs to a CV, not to a job: the library opens it for any CV with no
  // role selected, so it is mounted with the library rather than inside the job-scoped panel.
  const auditCv = cvs.find((cv) => cv.id === auditCvId);

  useEffect(() => {
    window.scrollTo(0, 0);
    void getConnectedFolderName().then((name) => {
      setFolderName(name);
      if (name) void syncFolderCvs(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dirty) setDraft(selectedCv?.profile ?? profile);
  }, [profile, selectedCv, dirty]);

  useEffect(() => {
    if (jobId) setTab('tailor');
  }, [jobId]);

  function patch(patchValue: Partial<Profile>) {
    // Pin the original record on the first keystroke. A background sync
    // may change the selection while the user is still editing.
    masterEdit.current = { cvId: dirty ? masterEdit.current.cvId : selectedCv?.id };
    setDraft((current) => ({ ...current, ...patchValue }));
    setDirty(true);
  }

  async function saveMaster() {
    const submitted = masterEdit.current;
    if (submitted.cvId && !cvs.some(cv => cv.id === submitted.cvId)) {
      return toast('The original CV is no longer available. Copy your edits before leaving.');
    }
    // A CV may predate a change to the owner's application preferences.
    const { jobSearch: _search, jobSearchUpdatedAt: _updated, ...content } = draft;
    if (submitted.cvId) updateCv(submitted.cvId, { profile: content });
    updateProfile(content);
    rescoreAll();
    await waitForLocalSave();
    if (localSaveFailed()) return toast('Local save failed. Export a backup from Settings.');
    if (masterEdit.current !== submitted) return toast('Your latest edits are still unsaved.');
    setDirty(false);
    toast('Master CV saved and all scores refreshed');
  }

  /** Reads a PDF's own content into a profile. Falls back to the base profile when nothing could be read. */
  async function profileFromPdf(file: File, base: Profile): Promise<{ profile: Profile; note: string; suggested?: CVCategory }> {
    if (file.type !== 'application/pdf') return { profile: base, note: '' };
    try {
      const { importCvFromPdf, mergeImportedIntoProfile, suggestCategory } = await import('../lib/cvImport');
      const imported = await importCvFromPdf(await file.arrayBuffer());
      if (!imported.profile.experiences.length) return { profile: base, note: '' };
      const found = imported.profile;
      return {
        profile: mergeImportedIntoProfile(base, imported),
        suggested: suggestCategory(imported, file.name),
        note: ` Read ${found.experiences.length} roles and ${found.skills.length} skills from the PDF; confirm the profile in the ATS panel to allow tailored PDFs.`
      };
    } catch {
      return { profile: base, note: '' };
    }
  }

  async function uploadCv(file: File) {
    // Read the PDF first: its headline suggests the category, so the dialog starts on the right answer.
    const read = await profileFromPdf(file, profile);
    const category = window.prompt('Category: lxd, instructional-design, teacher, language-ability or general', read.suggested ?? 'lxd') as CVCategory | null;
    if (!category) return;

    let extractedText = '';
    try {
      extractedText = file.type === 'application/pdf' ? await extractPdfText(file) : await file.text();
    } catch {
      toast('CV text extraction was unavailable; the original file can still be stored.');
    }

    const localDataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
    if (!localDataUrl) {
      toast('The selected file could not be read. No CV record was created.');
      return;
    }

    const now = new Date().toISOString();
    const cvId = `cv:${Date.now()}`;
    let receipt: { url: string; sha256: string; verifiedAt: string } | undefined;
    let storageError: string | undefined;

    try {
      const { uploadCv } = await import('../lib/cvStorage');
      const cv: CVAsset = {
        id: cvId, label: file.name, category, fileName: file.name, mimeType: file.type,
        size: file.size, localDataUrl, extractedText, profile: read.profile, active: true,
        defaultForCategories: [category], createdAt: now, updatedAt: now
      };
      receipt = await uploadCv(cv, localDataUrl, file.name);
    } catch (error) {
      storageError = error instanceof Error ? error.message : 'Unknown cloud upload error';
    }

    upsertCv({
      id: cvId, label: file.name, category, fileName: file.name, mimeType: file.type, size: file.size,
      source: 'upload', localDataUrl,
      storageUrl: receipt?.url, storageSha256: receipt?.sha256,
      storageStatus: receipt ? 'cloud-verified' : 'local-only',
      storageVerifiedAt: receipt?.verifiedAt, storageError,
      extractedText, profile: read.profile, active: true, defaultForCategories: [category], createdAt: now, updatedAt: now
    });

    toast((receipt
      ? `${file.name} uploaded and byte-verified in cloud storage.`
      : `${file.name} saved locally only. Cloud upload failed; use Retry cloud upload when ready.`) + read.note);
  }

  async function verifyCvCloud(cv: CVAsset, original?: File) {
    setVerifyingCvId(cv.id);
    try {
      const { verifyCvStorage } = await import('../lib/cvStorage');
      const result = await verifyCvStorage(cv, original);
      const current = useStore.getState().cvs.find(c => c.id === cv.id);
      if (!current || current.storageUrl !== cv.storageUrl || current.updatedAt !== cv.updatedAt) {
        toast('The selected CV changed during verification. Check the current copy again.');
        return;
      }
      updateCv(cv.id, {
        storageUrl: result.url,
        storageSha256: result.sha256,
        storageStatus: result.status,
        storageVerifiedAt: result.verifiedAt,
        storageError: undefined
      });
      toast(result.status === 'cloud-verified'
        ? `${cv.fileName ?? cv.label}: cloud copy verified byte-for-byte.`
        : `${cv.fileName ?? cv.label}: cloud copy is reachable; original bytes are not available here for comparison.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cloud verification failed';
      // Choosing a different original says nothing about the health of the stored copy.
      if (!original && useStore.getState().cvs.find(c => c.id === cv.id) === cv) updateCv(cv.id, {
        storageStatus: cv.storageUrl ? 'cloud-error' : 'local-only',
        storageError: message
      });
      toast(`${cv.fileName ?? cv.label}: ${message}`);
    } finally {
      setVerifyingCvId(null);
    }
  }

  function generate() {
    if (!result || (edit && !window.confirm('Replace your unsaved CV changes with a new draft?'))) return;
    setGeneratedFor(key);
    if (hasSaved) changeTailoring({ summary: result.summary, bullets: result.bullets });
    else forgetEdit();
    toast('Tailored draft generated. Review the text before saving.');
  }

  async function commitTailoring() {
    if (!job || !selectedCv || !generated || !canTailorPdf(selectedCv, cvs)) return;
    saveTailored(job.id, summary, bullets, selectedCv.id);
    await waitForLocalSave();
    if (localSaveFailed()) return toast('Local save failed. Export a backup from Settings.');
    forgetEdit();
    toast('Tailoring saved to this job');
  }

  function downloadTailoring() {
    if (!job || !selectedCv || !result) return;
    try {
      const pdf = buildTailoredCv({ ...job, tailoredCvId: selectedCv.id, tailoredSummary: summary, tailoredBullets: bullets }, selectedCv);
      downloadBlob(pdf.fileName, new Blob([new Uint8Array(pdf.bytes)], { type: 'application/pdf' }));
    } catch {
      toast('Check the CV content and try again.');
    }
  }

  function cvText(tailored = false): string {
    const p = tailored ? tailoringProfile : draft;
    const lines = [
      p.name,
      p.headline,
      [p.location, p.email, p.phone].filter(Boolean).join(' · '),
      [p.linkedin, p.portfolio].filter(Boolean).join(' · '),
      '',
      'PROFILE',
      (tailored && summary) || p.summary,
      '',
      'EXPERIENCE'
    ];
    for (const experience of p.experiences) {
      const chosen = tailored && generated ? bullets.filter((bullet) => bullet.experienceId === experience.id) : [];
      lines.push(`${experience.role} — ${experience.organisation} (${experience.period})`);
      const bulletTexts = chosen.length ? chosen.map((bullet) => bullet.text) : experience.bullets;
      for (const bullet of bulletTexts) lines.push(`• ${bullet}`);
      lines.push('');
    }
    lines.push('SKILLS', (tailored && result ? result.skills : p.skills).join(' · '), '', 'TOOLS', (tailored && result ? result.tools : p.tools).join(' · '), '', 'LANGUAGES', p.languages.map((l) => `${l.name} (${l.level})`).join(' · '), '', 'EDUCATION');
    for (const education of p.education) lines.push(`${education.degree} — ${education.institution} (${education.period})`);
    if (p.certifications.length) lines.push('', 'CERTIFICATIONS', ...p.certifications);
    return lines.join('\n');
  }

  async function syncFolderCvs(requestPermission = true) {
    setFolderBusy(true);
    try {
      let entries;
      try {
        entries = await listCvPdfs(requestPermission);
      } catch {
        if (requestPermission) toast('Could not read the CV folder — permission not granted');
        return;
      }
      const now = new Date().toISOString();
      const state = useStore.getState();
      const folderIds = new Set(entries.map((entry) => `cvfolder:${entry.name}`));
      for (const entry of entries) {
        const id = `cvfolder:${entry.name}`;
        const existing = state.cvs.find((cv) => cv.id === id);
        if (existing) {
          if (existing.size !== entry.size) updateCv(id, { size: entry.size });
          continue;
        }
        let extractedText = '';
        let entryProfile = useStore.getState().profile;
        try {
          const file = await readCvPdf(entry.name);
          if (file.type === 'application/pdf') {
            extractedText = await extractPdfText(file);
            entryProfile = (await profileFromPdf(file, entryProfile)).profile;
          }
        } catch {
          // text extraction is best-effort; the bytes are what matters
        }
        const category = categoryForFileName(entry.name);
        upsertCv({
          id,
          label: entry.name,
          category,
          fileName: entry.name,
          mimeType: 'application/pdf',
          size: entry.size,
          extractedText,
          profile: entryProfile,
          source: 'folder',
          active: true,
          isMaster: false,
          defaultForCategories: [category],
          createdAt: now,
          updatedAt: now
        });
      }
      // Folder is the source of truth: drop entries whose file disappeared.
      for (const cv of useStore.getState().cvs) {
        if (cv.source === 'folder' && !folderIds.has(cv.id)) removeCv(cv.id);
      }
      // Default master: the Learning Experience CV, else the first folder CV.
      const after = useStore.getState().cvs;
      if (!after.some((cv) => cv.isMaster)) {
        // Prefer Learning Experience CV regardless of source (folder/upload), else first real CV
        const auto = after.find((cv) => cv.id !== 'cv-master-default' && /learning[\s_-]*experience/i.test(cv.fileName ?? ''))
          ?? after.find((cv) => cv.id !== 'cv-master-default');
        if (auto) useStore.getState().updateCv(auto.id, { isMaster: true });
      }
      if (requestPermission) toast(`CV folder synced — ${entries.length} PDF${entries.length === 1 ? '' : 's'}`);
    } finally {
      setFolderBusy(false);
      setFolderName(await getConnectedFolderName());
    }
  }

  async function connectFolder() {
    try {
      const name = await connectCvFolder();
      setFolderName(name);
      toast(`Folder “${name}” connected`);
      await syncFolderCvs(true);
    } catch (error) {
      if ((error as { name?: string })?.name !== 'AbortError') {
        toast('Could not connect the folder (needs Chrome/Edge and a folder you can pick)');
      }
    }
  }

  async function disconnectFolder() {
    await disconnectCvFolder();
    for (const cv of useStore.getState().cvs.filter((item) => item.source === 'folder')) removeCv(cv.id);
    setFolderName(null);
    toast('CV folder disconnected — its files were removed from the library');
  }

  function setMaster(id: string) {
    if (!confirmSwitch()) return;
    for (const cv of cvs) updateCv(cv.id, { isMaster: cv.id === id });
    toast('Master CV updated');
  }

  async function downloadOriginalCv(cv: typeof cvs[number]) {
    const ok = await downloadCvAsset(cv);
    toast(ok === 'ok' ? `Saved ${cv.fileName ?? cv.label}` : 'Original PDF not available — sign in or connect the CV folder');
  }

  /** Deleting a CV should also drop its cloud copy, so R2 does not keep orphans. */
  async function removeCvCloud(cv: typeof cvs[number]) {
    if (!cv.storageUrl) return;
    try {
      const { deleteCvStorage } = await import('../lib/cvStorage');
      await deleteCvStorage(cv);
    } catch {
      // the library entry is gone either way — a leftover object is harmless
    }
  }

  function hasOriginalBytes(cv: typeof cvs[number]) {
    // A CV synced from another browser arrives with only a cloud URL —
    // the bytes still exist, so the original PDF must stay downloadable.
    return Boolean(cv.localDataUrl || cv.storageUrl || cv.source === 'folder');
  }

  function preferredOriginalCv() {
    // Only CVs with downloadable bytes can be saved. Prefer the explicitly
    // selected CV, then a master with bytes, then any CV with bytes.
    const explicitlySelected = saveFromCv ? cvs.find((cv) => cv.id === saveFromCv && hasOriginalBytes(cv)) : undefined;
    if (explicitlySelected) return explicitlySelected;
    const masterWithBytes = cvs.find((cv) => cv.isMaster && hasOriginalBytes(cv));
    if (masterWithBytes) return masterWithBytes;
    return cvs.find(hasOriginalBytes);
  }

  return (
    <div className="page cv-editor">
      <header className="page-head">
        <div>
          <div className="eyebrow">06 · CV studio</div>
          <h1 className="page-title">
            Tailor the story, <em>not the facts.</em>
          </h1>
          <p className="page-lede">
            One master CV, kept honest. For each role, the studio reorders and re-emphasises the bullets that already
            exist — it never invents experience. You edit the result before anything is sent.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(cvText(true)).then(() => toast('CV copied'))}>
            <Copy size={14} /> Copy master text
          </button>
          {cvs.length > 1 ? (
            <select className="select" value={saveFromCv ?? ''} onChange={(event) => setSaveFromCv(event.target.value || null)} title="Select CV to save">
              <option value="">From master CV</option>
              {cvs.map((cv) => (
                <option key={cv.id} value={cv.id}>{cv.label}</option>
              ))}
            </select>
          ) : null}
          <button
            className="btn btn-ghost"
            disabled={!cvs.some(hasOriginalBytes)}
            title={cvs.some(hasOriginalBytes) ? 'Save the original PDF' : 'No original PDFs on this device — re-upload a CV to make it downloadable everywhere'}
            onClick={() => {
              const chosen = preferredOriginalCv();
              if (chosen) void downloadOriginalCv(chosen);
              else toast('No original PDF on this device — re-upload the CV once and it will sync to every browser');
            }}
          >
            <FileDown size={14} /> Save original PDF
          </button>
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
              {folderSupported ? (
                <div className="stack-sm mb-16">
                  {folderName ? (
                    <div className="row-between small">
                      <span className="row"><Star size={14} fill="#b4470f" /> Connected: <strong>{folderName}</strong></span>
                      <span className="row">
                        <button className="btn btn-ghost btn-sm" onClick={() => void syncFolderCvs(true)} disabled={folderBusy}><RefreshCw size={12} /> Sync</button>
                        <button className="btn btn-ghost btn-sm" onClick={disconnectFolder}><FolderOpen size={12} /> Disconnect</button>
                      </span>
                    </div>
                  ) : (
                    <button className="btn btn-ghost btn-sm" onClick={connectFolder}><FolderOpen size={13} /> Connect CV folder (read-only)</button>
                  )}
                  <p className="hint">Folder originals stay on disk. File details and extracted text can sync. Uploading a CV also sends the original to cloud storage.</p>
                </div>
              ) : (
                <p className="hint mb-16">Folder access is unavailable. Uploading a CV sends the original to cloud storage and syncs extracted text.</p>
              )}
              <input id="cv-upload" className="hidden" type="file" accept=".pdf,.doc,.docx,.txt" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadCv(file); event.currentTarget.value = ''; }} />
              <div className="stack-sm mb-16">
                {cvs.map((cv) => {
                  const isBuiltinMaster = cv.id === 'cv-master-default';
                  const badge = cv.source === 'folder' ? (
                    <span className="tag tag-tiny" style={{marginRight:4}}>folder</span>
                  ) : cv.localDataUrl ? (
                    <span className="tag tag-tiny" style={{marginRight:4}}>upload</span>
                  ) : (
                    <span className="tag tag-tiny" style={{marginRight:4}}>master</span>
                  );
                  const cloudLabel = cv.source === 'folder' ? 'Folder only'
                    : cv.storageStatus === 'cloud-verified' ? 'Cloud verified'
                    : cv.storageStatus === 'cloud-available' ? 'Cloud reachable · legacy'
                    : cv.storageStatus === 'cloud-error' ? 'Cloud error'
                    : cv.storageUrl ? 'Cloud not verified' : 'Local only';
                  return <div key={cv.id} className="card card-pad cv-item">
                    <div className="row-between wrap">
                      <span style={{minWidth:0, overflowWrap:'anywhere'}}>
                        <strong>{cv.label}</strong>{cv.isMaster && <Star size={12} fill="#b4470f" className="ml-4" />}
                        <br /><span className="hint">{badge}{cv.category} · {cv.fileName ?? 'profile data'}</span>
                        <br /><span className="tag tag-tiny" title={cv.storageError ?? cloudLabel}>{cloudLabel}</span>
                        {cv.storageError && <><br /><span className="hint" role="status">{cv.storageError}</span></>}
                      </span>
                      <span className="row wrap">
                        {!isBuiltinMaster && cv.source !== 'folder' && (cv.localDataUrl || cv.storageUrl) && (
                          <button className="btn btn-ghost btn-sm" disabled={verifyingCvId === cv.id}
                            onClick={() => void verifyCvCloud(cv)}>
                            {verifyingCvId === cv.id ? 'Checking…' : cv.storageUrl ? 'Verify cloud' : 'Retry cloud upload'}
                          </button>
                        )}
                        {!isBuiltinMaster && cv.storageUrl && !cv.localDataUrl && !cv.storageSha256 && (
                          <label className="small stack-sm">
                            Compare original PDF locally
                            <input type="file" accept=".pdf,application/pdf" disabled={!!verifyingCvId}
                              aria-label={`Compare original PDF for ${cv.label}`}
                              onChange={event => {
                                const original = event.currentTarget.files?.[0];
                                event.currentTarget.value = '';
                                if (original) void verifyCvCloud(cv, original);
                              }} />
                          </label>
                        )}
                        {!isBuiltinMaster && <button className="btn btn-ghost btn-sm" style={{color:'var(--error)'}} onClick={() => { if (confirm(`Delete "${cv.label}"?`)) { removeCv(cv.id); void removeCvCloud(cv); } }}><Trash2 size={12} /></button>}
                      </span>
                    </div>
                    <div className="row wrap" style={{marginTop:10}}>
                      <label className="row small"><input type="checkbox" checked={cv.active} onChange={(event) => updateCv(cv.id, { active: event.target.checked })} /> Active</label>
                      {!isBuiltinMaster && <button className="btn btn-ghost btn-sm" onClick={() => setMaster(cv.id)}>Make master</button>}
                      {!isBuiltinMaster && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => setAuditCvId((current) => (current === cv.id ? null : cv.id))}
                          title="Check the PDF an ATS will read — needs no job open"
                        >
                          <ShieldCheck size={12} /> {auditCvId === cv.id ? 'Close audit' : 'Audit CV'}
                        </button>
                      )}
                    </div>
                  </div>;
                })}
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => document.getElementById('cv-upload')?.click()}><Upload size={13} /> Upload another CV</button>
            </div>
            {auditCv ? <AtsPanel cv={auditCv} autoRun /> : null}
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
                Your profile syncs through Firebase. Keep a private backup from Settings before changing devices.
              </p>
              <button className="btn btn-ghost btn-sm mt-16" onClick={() => downloadText('gmp-cv-text.txt', cvText())}>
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
              onChange={(event) => { if (confirmSwitch()) setParams({ job: event.target.value }); }}
              aria-label="Select job"
            >
              <option value="">Select a role…</option>
              {job && !feed.some(item => item.id === job.id) && <option value={job.id}>{job.title} — {job.company} (current record)</option>}
              {feed.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.company}
                </option>
              ))}
            </select>
            {job ? <select className="select" value={selectedCvId ?? ''} onChange={(event) => { if (confirmSwitch()) updateJob(job.id, { selectedCvId: event.target.value }); }} aria-label="Master CV for this job">
              <option value="">Select master CV…</option>
              {cvs.filter((cv) => cv.active).map((cv) => <option key={cv.id} value={cv.id}>{cv.label} · {cv.category}</option>)}
            </select> : null}
            <button className="btn" onClick={generate} disabled={!result}>
              <Wand2 size={14} /> Generate tailoring
            </button>
            {edit && <span role="status">Unsaved CV edits</span>}
            {generated ? (
              <button className="btn btn-ghost" onClick={commitTailoring} disabled={!canTailorPdf(selectedCv, cvs)}>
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
                {!result && <p role="status">{!hasPostingText(job) ? 'Open the full posting to tailor this CV.' : 'Select a verified CV to tailor this role.'}</p>}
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
                <textarea className="textarea" rows={7} aria-label="Tailored profile" value={summary} onChange={(event) => changeTailoring({ summary: event.target.value, bullets })} />

                <div className="section-head mt-24">
                  <span className="section-num">02</span>
                  <h2 className="section-title">Selected bullets</h2>
                  <span className="section-rule" />
                </div>
                <div className="stack">
                  {bullets.map((bullet) => (
                    <div key={bullet.id} className="card card-pad">
                      <div className="mono mb-16 document-text">{bullet.role}</div>
                      <textarea
                        className="textarea"
                        rows={3}
                        value={bullet.text}
                        onChange={(event) =>
                          changeTailoring({ summary, bullets: bullets.map(item => item.id === bullet.id ? { ...item, text: event.target.value } : item) })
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
                      {tailoringProfile.name}
                    </div>
                    <div className="doc-meta">{job.title} · {job.company}</div>
                    {summary}
                  </div>
                  <div className="row wrap mt-16">
                    <button className="btn btn-ghost btn-sm" onClick={() => copyText(cvText(true)).then(() => toast('Tailored CV copied'))}>
                      <Copy size={12} /> Copy tailored text
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={!result} onClick={downloadTailoring}>
                      <FileDown size={12} /> Download tailored CV
                    </button>
                  </div>
                </div>
                <AtsPanel job={job} cv={selectedCv} />
              </aside>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
