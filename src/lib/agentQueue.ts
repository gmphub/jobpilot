import {
  collection, doc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp,
  type Firestore, type Timestamp, type Transaction
} from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import { OWNER_UIDS } from './access';
import type { AgentQuestion } from './agentTypes';
import { roleReservationKey } from './roleReservation';

export interface AgentPolicy {
  enabled: boolean;
  uid: string;
  started: number;
  filterKey: string;
  generation: string;
}

interface Vacancy {
  key: string;
  jobId: string;
  title: string;
  company: string;
  url: string;
  discovered: number;
}
type Role = Pick<Vacancy, 'company' | 'title'>;
type Channel = 'form' | 'email';

interface Outcome {
  state: 'review' | 'blocked' | 'excluded' | 'confirmed' | 'uncertain';
  reason: string;
  questions?: AgentQuestion[];
}

export interface AgentRow extends Vacancy {
  uid: string;
  started: number;
  updated: number;
  generation: string;
  token: string;
  leaseUntil: number;
  state: 'queued' | 'preparing' | 'reserved' | Outcome['state'];
  questions: AgentQuestion[];
  reason: string;
  answers: Record<string, string>;
}

type StoredPolicy = Omit<AgentPolicy, 'started'> & { started: Timestamp };
type StoredRow = Omit<AgentRow, 'started' | 'updated' | 'leaseUntil'> & {
  started: Timestamp; updated: Timestamp; leaseSeconds: number; questionIds: string[];
};
const toPolicy = (data?: StoredPolicy): AgentPolicy | null =>
  data ? { ...data, started: data.started.toMillis() } : null;
function toRow(data: StoredRow): AgentRow {
  const { updated, started, leaseSeconds, questionIds: _ids, ...row } = data;
  return { ...row, started: started.toMillis(), updated: updated.toMillis(),
    leaseUntil: row.state === 'preparing' ? updated.toMillis() + leaseSeconds * 1000 : 0 };
}

// Undefined is the normal runner. A desktop in standby (zero or an expired
// handoff) can recover an expired preparation, never a fresh or requeued job.
export function claimable(row: AgentRow, generation: string, validUntil?: number, now = Date.now()) {
  const fresh = validUntil === undefined || (Number.isSafeInteger(validUntil) && now < validUntil);
  return (fresh && row.state === 'queued') || (row.state === 'preparing' &&
    (row.leaseUntil <= now || (fresh && row.generation !== generation)));
}

// Give every new or explicitly resumed job a first pass before recovering
// expired preparations. A desktop-only lease can otherwise take the same
// scarce cloud slot on every wake. The transaction still checks the live row.
export function claimOrder(rows: readonly AgentRow[], generation: string, validUntil?: number, now = Date.now()) {
  return rows.filter(row => claimable(row,generation,validUntil,now)).sort((a,b) =>
    Number(a.state === 'preparing') - Number(b.state === 'preparing') ||
    (a.state === 'preparing' ? a.updated - b.updated : a.discovered - b.discovered));
}

function checkQuestions(questions: AgentQuestion[]) {
  if (questions.length === 0 || questions.length > 50 || new Set(questions.map(q => q.id)).size !== questions.length ||
    questions.some(q => !q.id || q.id.length > 512 || Object.hasOwn(Object.prototype, q.id) ||
      /^__.*__$/.test(q.id) || !q.label.trim() || !Array.isArray(q.options) || q.options.some(opt => typeof opt !== 'string'))) {
    throw new Error('Review requires distinct, valid questions for this vacancy.');
  }
}

// Never make an employer request inside a transaction. Firestore may run its callback
// multiple times. Only a successfully committed reservation permits a single click.
export function agentQueue(db: Firestore, uid: string) {
  const control = doc(db, 'users', OWNER_UIDS[0], 'agent', 'policy');
  const rows = collection(control, 'queue');
  function ref(key: string) {
    if (!/^[a-zA-Z0-9_-]{1,256}$/.test(key) || key.startsWith('mailrole_')) throw new Error('Invalid employer vacancy key.');
    return doc(rows, key);
  }
  const legacy = (key: string) => doc(control, 'legacy', key);
  // Email has no reliable requisition ID across boards. Serialize the first
  // form reservation with email, but keep distinct form requisitions separate.
  async function reserveRole(tx: Transaction, key: string, channel: Channel, role?: Role, other?: Role) {
    if (!role) throw new Error('Missing vacancy details for batch reservation.');
    const ids = new Set([await roleReservationKey(role)]);
    if (other) ids.add(await roleReservationKey(other));
    const markers = await Promise.all([...ids].map(id => tx.get(legacy(id))));
    for (const marker of markers) {
      if (!marker.exists()) {
        tx.set(marker.ref, { uid, selectionId: channel + ':' + key, reserved: serverTimestamp() });
      } else if (channel === 'email' || !/^form:[a-zA-Z0-9_-]{1,256}$/.test(marker.get('selectionId'))) {
        throw new Error('Another application attempt exists for this role.');
      }
    }
  }
  async function authorized(tx: Transaction, row?: StoredRow) {
    const policy = (await tx.get(control)).data() as StoredPolicy | undefined;
    if (!policy?.enabled || policy.uid !== uid ||
      (row && (row.uid !== uid || !policy.started.isEqual(row.started)))) {
      throw new Error('Automation is paused or authorization changed.');
    }
    return policy;
  }
  async function mutate(key: string, operation: (tx: Transaction, row: StoredRow) => Promise<Partial<StoredRow>>) {
    const target = ref(key);
    await runTransaction(db, async tx => {
      const row = (await tx.get(target)).data() as StoredRow | undefined;
      if (!row || row.uid !== uid) throw new Error('Missing vacancy or account changed.');
      const changes = await operation(tx, row);
      tx.update(target, { ...changes, updated: serverTimestamp() });
    });
  }
  async function preparing(tx: Transaction, row: StoredRow, token: string) {
    const policy = await authorized(tx, row);
    if (row.state !== 'preparing' || row.generation !== policy.generation ||
        row.token !== token || toRow(row).leaseUntil <= Date.now()) {
      throw new Error('Preparation expired or another runner owns this application.');
    }
  }

  return {
    async policy() {
      return toPolicy((await getDocFromServer(control)).data() as StoredPolicy | undefined);
    },
    async get(key: string) {
      const data = (await getDocFromServer(ref(key))).data() as StoredRow | undefined;
      return data ? toRow(data) : null;
    },
    watch(onChange: (policy: AgentPolicy | null, rows: AgentRow[]) => void, onError: (e: Error) => void) {
      let policy: AgentPolicy | null | undefined;
      let jobs: AgentRow[] | undefined;
      function emit() { if (policy !== undefined && jobs) onChange(policy, jobs); }
      const options = { includeMetadataChanges: true };
      const stopPolicy = onSnapshot(control, options, snapshot => {
        if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
        policy = toPolicy(snapshot.data() as StoredPolicy | undefined);
        emit();
      }, onError);
      const stopRows = onSnapshot(rows, options, snapshot => {
        if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
        jobs = snapshot.docs.map(d => toRow(d.data() as StoredRow)).sort((a,b) => a.discovered - b.discovered);
        emit();
      }, onError);
      return () => { stopPolicy(); stopRows(); };
    },
    async enable(filterKey: string) {
      if (!filterKey.trim() || filterKey.length > 256) throw new Error('Invalid filter identity.');
      await runTransaction(db, async tx => {
        const previous = (await tx.get(control)).data() as StoredPolicy | undefined;
        if (previous?.enabled) throw new Error('Pause the current authorization first.');
        const resume = previous?.uid === uid && previous.filterKey === filterKey;
        tx.set(control, { uid, filterKey, enabled: true, generation: crypto.randomUUID(),
          started: resume ? previous.started : serverTimestamp() });
      });
    },
    async pause() {
      await runTransaction(db, async tx => {
        const snap = await tx.get(control);
        if (snap.get('enabled')) tx.update(control, { enabled: false });
      });
    },
    async enqueue(input: Vacancy) {
      const { key, jobId, title, company, url, discovered } = input;
      const target = ref(key);
      await runTransaction(db, async tx => {
        const policy = await authorized(tx);
        if (!Number.isSafeInteger(discovered) || discovered <= policy.started.toMillis()) {
          throw new Error('This vacancy predates activation.');
        }
        if ((await tx.get(target)).exists() || (await tx.get(legacy(key))).exists()) return;
        tx.set(target, { key, jobId, title, company, url, discovered, uid, started: policy.started,
          generation: policy.generation, state: 'queued', reason: '', questions: [], questionIds: [], answers: {},
          updated: serverTimestamp(), token: '', leaseSeconds: 0 });
      }).catch(async error => {
        if (error instanceof FirebaseError && error.code === 'permission-denied' &&
          (await getDocFromServer(target)).exists()) return;
        throw error;
      });
    },
    async claim(key: string, leaseSeconds = 120, validUntil?: number): Promise<string | null> {
      const target = ref(key);
      const token = crypto.randomUUID();
      return runTransaction(db, async tx => {
        const row = (await tx.get(target)).data() as StoredRow | undefined;
        if (!row) return null;
        const policy = await authorized(tx, row);
        if ((await tx.get(legacy(key))).exists()) return null;
        // Check the server row after every awaited read, including on retries.
        // Discovery, contention or sleep can outlast the quota handoff.
        if (!claimable(toRow(row), policy.generation, validUntil)) return null;
        tx.update(target, { state: 'preparing', token, generation: policy.generation,
          leaseSeconds, updated: serverTimestamp() });
        return token;
      }).catch(async error => {
        // With two live transactions, rules can reject the losing write before a
        // transaction retry. Treat only a verified competing claim as a miss.
        if (error instanceof FirebaseError && error.code === 'permission-denied') {
          const latest = (await getDocFromServer(target)).data() as StoredRow | undefined;
          if ((latest && latest.state !== 'queued' && latest.token !== token) ||
              (await getDocFromServer(legacy(key))).exists()) return null;
        }
        throw error;
      });
    },
    check: (key: string, token: string) => mutate(key, async (tx, row) => {
      await preparing(tx, row, token);
      return {}; // Renew against server time and revalidate the executing account in the rules.
    }),
    // The existing batch runner has a separate immutable approval. It still needs
    // the same cross-host vacancy exclusion, even before automation is activated.
    async reserveLegacy(key: string, selectionId: string, reconciled: readonly string[] = [], role?: Role) {
      const target = ref(key);
      await runTransaction(db, async tx => {
        const row = (await tx.get(target)).data() as StoredRow | undefined;
        const previous = (await tx.get(legacy(key))).data();
        if ((row && ['preparing', 'reserved', 'uncertain', 'confirmed'].includes(row.state)) ||
          (previous && (previous.uid !== uid || previous.selectionId === selectionId ||
            !reconciled.includes(previous.selectionId)))) {
          throw new Error('Another application attempt exists for this vacancy.');
        }
        await reserveRole(tx, key, 'form', role ?? row, role && row);
        if (row && row.state !== 'excluded') {
          tx.update(target, { state: 'excluded', questions: [], questionIds: [],
            reason: 'Reserved by a separately approved application.', updated: serverTimestamp() });
        }
        tx.set(legacy(key), { uid, selectionId, reserved: serverTimestamp(),
          ...(previous ? { replaces: previous.selectionId } : {}) });
      });
    },
    reserve: (key: string, token: string, channel: Channel = 'form') => mutate(key, async (tx, row) => {
      await preparing(tx, row, token);
      if ((await tx.get(legacy(key))).exists()) throw new Error('Already reserved by a batch.');
      await reserveRole(tx, key, channel, row);
      return { state: 'reserved' };
    }),
    finish: (key: string, token: string, outcome: Outcome) => mutate(key, async (tx, row) => {
      const { state, reason } = outcome;
      if (state === 'confirmed' || state === 'uncertain') {
        // A receipt may arrive after pause. Never unlock a submitted or ambiguous attempt.
        if (row.token !== token || !(row.state === 'reserved' || (row.state === 'uncertain' && state === 'confirmed'))) {
          throw new Error('No matching submission reservation.');
        }
      } else {
        await preparing(tx, row, token);
      }
      const questions = state === 'review' ? outcome.questions ?? [] : [];
      if (state === 'review') checkQuestions(questions);
      return { state, reason, questions, questionIds: questions.map(q => q.id) };
    }),
    answer: (key: string, answers: Record<string, string>, metadata?: AgentRow) => mutate(key, async (tx, row) => {
      const policy = await authorized(tx, row);
      // A late posting can unblock a preview, never a changed review, lease,
      // applicant decision, login prompt or a previous submission attempt.
      if (metadata && (row.state !== 'blocked' || row.reason !== 'The posting needs a full description.' ||
          row.generation !== policy.generation || row.generation !== metadata.generation ||
          row.updated.toMillis() !== metadata.updated || row.jobId !== metadata.jobId ||
          row.title !== metadata.title || row.company !== metadata.company || row.url !== metadata.url ||
          row.questions.length || Object.keys(row.answers).length || row.key !== metadata.key)) {
        throw new Error('The preview changed.');
      }
      if (row.state !== 'review' && row.state !== 'blocked') throw new Error('This vacancy cannot be resumed.');
      if ((await tx.get(legacy(key))).exists()) throw new Error('Already reserved by a batch.');
      if (row.state === 'review') checkQuestions(row.questions);
      if (Object.keys(answers).length !== row.questions.length) throw new Error('Answer only the listed questions.');
      const next = { ...row.answers };
      for (const question of row.questions) {
        const value = Object.hasOwn(answers, question.id) ? answers[question.id]?.trim() : '';
        if (!value || value.length > 10000 || (question.options.length && !question.options.includes(value))) {
          throw new Error('A required answer is missing or does not match the listed options.');
        }
        next[question.id] = value;
      }
      return { state: 'queued', token: '', leaseSeconds: 0, answers: next, questions: [], questionIds: [], reason: '' };
    })
  };
}
