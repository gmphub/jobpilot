import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FileUp } from 'lucide-react';
import { useStore } from '../store/useStore';
import { extractPdfText } from '../lib/pdf';
import { COMPETENCY_TAXONOMY, TARGET_TITLE_PATTERNS } from '../lib/constants';
import { STARTER_JOBS } from '../lib/starterJobs';
import { useScan } from '../hooks/useScan';
import { toast } from '../components/Toast';

export function Onboarding() {
  const navigate = useNavigate();
  const profile = useStore((state) => state.profile);
  const updateProfile = useStore((state) => state.updateProfile);
  const updateSettings = useStore((state) => state.updateSettings);
  const settings = useStore((state) => state.settings);
  const upsertJobs = useStore((state) => state.upsertJobs);
  const { run } = useScan();

  const [step, setStep] = useState(0);
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [location, setLocation] = useState(profile.location);
  const [cvText, setCvText] = useState('');
  const [detected, setDetected] = useState<string[]>([]);
  const [titles, setTitles] = useState<string[]>(profile.targetTitles);
  const [reading, setReading] = useState(false);
  const [loadStarter, setLoadStarter] = useState(true);
  const [scanNow, setScanNow] = useState(true);

  async function readPdf(file: File) {
    setReading(true);
    try {
      const text = await extractPdfText(file);
      setCvText(text);
      const lower = text.toLowerCase();
      const skills = COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => lower.includes(term.toLowerCase()))).map((item) => item.label);
      setDetected(skills);
      const foundTitles = TARGET_TITLE_PATTERNS.filter((title) => text.toLowerCase().includes(title)).map((title) =>
        title.replace(/\b\w/g, (character) => character.toUpperCase())
      );
      setTitles([...new Set([...foundTitles, ...profile.targetTitles])].slice(0, 8));
      toast(`${skills.length} skills detected in the CV`);
    } catch (error) {
      toast(error instanceof Error ? `Could not read the PDF: ${error.message}` : 'Could not read the PDF');
    } finally {
      setReading(false);
    }
  }

  function finish() {
    updateProfile({
      name,
      email,
      location,
      skills: [...new Set([...detected, ...profile.skills])],
      targetTitles: titles
    });
    updateSettings({ onboardingComplete: true });
    if (loadStarter) upsertJobs(STARTER_JOBS);
    navigate('/');
    if (scanNow) setTimeout(() => run(true), 400);
  }

  return (
    <div className="onboard">
      <div className="onboard-left">
        <div>
          <div className="brand-mark" style={{ fontSize: 34 }}>
            Job<span style={{ fontStyle: 'italic' }}>Pilot</span>
            <span className="dot" />
          </div>
          <div className="brand-sub" style={{ color: 'rgba(246,242,234,.55)' }}>
            GMP · Remote LXD / ID desk
          </div>
        </div>
        <div>
          <p className="onboard-quote">
            “From the first onboarding step to the moment a concept <em>finally clicks.</em>”
          </p>
          <p className="small mt-16" style={{ color: 'rgba(246,242,234,.6)', maxWidth: 380 }}>
            That is how you describe your work. This desk is built for the search that matches it: fully remote,
            worldwide, and deliberately selective.
          </p>
        </div>
        <div className="mono" style={{ color: 'rgba(246,242,234,.45)' }}>
          Local-first · no account · your CV stays here
        </div>
      </div>

      <div className="onboard-right">
        <div className="steps">
          <span className={`step-dot ${step === 0 ? 'on' : ''}`}>01 Identity</span>
          <span className={`step-dot ${step === 1 ? 'on' : ''}`}>02 CV</span>
          <span className={`step-dot ${step === 2 ? 'on' : ''}`}>03 Search</span>
        </div>

        {step === 0 ? (
          <div>
            <div className="eyebrow">Step one</div>
            <h1 className="page-title" style={{ fontSize: 42 }}>
              Let’s set the desk.
            </h1>
            <p className="page-lede mb-16">
              These details appear on tailored CVs and cover letters. Nothing is uploaded anywhere.
            </p>
            <div className="form-grid">
              <div className="field span-2">
                <label>Full name</label>
                <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              <div className="field">
                <label>Location</label>
                <input className="input" value={location} onChange={(event) => setLocation(event.target.value)} />
              </div>
            </div>
            <button className="btn mt-24" onClick={() => setStep(1)} disabled={!name.trim()}>
              Continue <ArrowRight size={14} />
            </button>
          </div>
        ) : null}

        {step === 1 ? (
          <div>
            <div className="eyebrow">Step two</div>
            <h1 className="page-title" style={{ fontSize: 42 }}>
              Bring your CV in.
            </h1>
            <p className="page-lede mb-16">
              Drop the PDF and JobPilot extracts the text locally to detect your skills and target titles. You can also
              paste the text, or skip and fill it in later.
            </p>
            <label className="card card-pad row" style={{ cursor: 'pointer', borderStyle: 'dashed', justifyContent: 'center' }}>
              <FileUp size={18} />
              <span className="small">{reading ? 'Reading the PDF…' : 'Choose a PDF'}</span>
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) readPdf(file);
                }}
              />
            </label>

            <div className="field mt-16">
              <label>Or paste the CV text</label>
              <textarea className="textarea" rows={6} value={cvText} onChange={(event) => setCvText(event.target.value)} />
            </div>

            {detected.length ? (
              <div className="mt-16">
                <div className="mono mb-16">Detected competencies</div>
                <div className="tags">
                  {detected.map((skill) => (
                    <span key={skill} className="tag matched">
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="field mt-16">
              <label>Target titles (one per line)</label>
              <textarea className="textarea" rows={4} value={titles.join('\n')} onChange={(event) => setTitles(event.target.value.split('\n').filter(Boolean))} />
            </div>

            <div className="row mt-24">
              <button className="btn btn-ghost" onClick={() => setStep(0)}>
                Back
              </button>
              <button className="btn" onClick={() => setStep(2)}>
                Continue <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div>
            <div className="eyebrow">Step three</div>
            <h1 className="page-title" style={{ fontSize: 42 }}>
              Define the search.
            </h1>
            <p className="page-lede mb-16">
              Fully remote, worldwide. Italy-based, CET. The score will down-rank country-locked and hybrid roles
              automatically.
            </p>

            <div className="stack-sm">
              {Object.keys(settings.enabledSources).map((source) => (
                <label key={source} className="row-between card card-pad" style={{ cursor: 'pointer' }}>
                  <span>{source}</span>
                  <input
                    type="checkbox"
                    checked={settings.enabledSources[source]}
                    onChange={(event) =>
                      updateSettings({ enabledSources: { ...settings.enabledSources, [source]: event.target.checked } })
                    }
                  />
                </label>
              ))}
            </div>

            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span>Load illustrative starter roles to explore the workflow</span>
              <input type="checkbox" checked={loadStarter} onChange={(event) => setLoadStarter(event.target.checked)} />
            </label>
            <label className="row-between small mt-8" style={{ cursor: 'pointer' }}>
              <span>Run a live scan now</span>
              <input type="checkbox" checked={scanNow} onChange={(event) => setScanNow(event.target.checked)} />
            </label>

            <div className="row mt-24">
              <button className="btn btn-ghost" onClick={() => setStep(1)}>
                Back
              </button>
              <button className="btn" onClick={finish}>
                Open the desk <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
