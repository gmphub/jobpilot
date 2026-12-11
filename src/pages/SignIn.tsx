import { useEffect, useState } from 'react';
import { observeFirebaseUser, signInToFirebase, signOutOfFirebase } from '../lib/firebaseSync';
import { isOwner } from '../lib/access';
import { toast } from '../components/Toast';
import type { User } from 'firebase/auth';

export function SignIn() {
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const denied = user !== null && !isOwner(user.uid);

  useEffect(() => observeFirebaseUser(setUser), []);

  async function handleSignIn() {
    setBusy(true);
    try {
      await signInToFirebase();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google sign-in failed';
      toast(message);
    } finally {
      setBusy(false);
    }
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
            gmp · Remote LXD / ID desk
          </div>
        </div>
        <div>
          <p className="onboard-quote">
            “From the first onboarding step to the moment a concept <em>finally clicks.</em>”
          </p>
          <p className="small mt-16" style={{ color: 'rgba(246,242,234,.6)', maxWidth: 380 }}>
            This is a private workspace. Sign in with Google to continue.
          </p>
        </div>
        <div className="mono" style={{ color: 'rgba(246,242,234,.45)' }}>
          Local-first · account-synced workspace
        </div>
      </div>

      <div className="onboard-right">
        <div className="eyebrow">Sign in</div>
        <h1 className="page-title" style={{ fontSize: 42 }}>
          Welcome back.
        </h1>
        <p className="page-lede mb-16">
          This workspace is restricted to its owner. Sign in with the authorized Google account to open your desk.
        </p>
        <button className="btn" onClick={() => void handleSignIn()} disabled={busy} style={{ alignSelf: 'flex-start', padding: '12px 22px', fontSize: 15 }}>
          {busy ? 'Signing in…' : 'Continue with Google'}
        </button>
        {denied ? (
          <>
            <p className="page-lede" style={{ color: 'var(--danger)' }}>This desk is private. {user?.email ? `“${user.email}” is not authorized.` : 'Your account is not authorized.'}</p>
            <button className="btn" onClick={() => void signOutOfFirebase()} style={{ alignSelf: 'flex-start', padding: '12px 22px', fontSize: 15 }}>
              Sign out
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
