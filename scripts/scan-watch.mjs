// Fixed destination and request only. Both clocks ask the existing guarded
// workflow to scan. Neither reads any application, session, mail or ntfy data.
const base = '/repos/gmphub/jobpilot';
const feed = base + '/contents/public/automation/jobs.json?ref=main';
const workflow = base + '/actions/workflows/job-scan.yml';
const runs = workflow + '/runs?branch=main&per_page=20';
const minute = 60_000;
const cooldown = 5 * minute;
const valid = t => Number.isSafeInteger(t) && t > 0;
const timestamp = s => typeof s === 'string' ? Date.parse(s) : NaN;

// Save a reservation *before* POST. On interruption, wait for the attempt to
// become visible on GitHub and recheck the run list before another request.
export async function watchScan({ request, previous, save, now = Date.now, mac = false, dry = false }) {
  const started = now();
  const threshold = (mac ? 57 : 55) * minute;
  if (!valid(started)) throw Error('clock');
  if (!dry && valid(previous?.next) && previous.next > started &&
      previous.next <= started + threshold) return previous;
  let state = { checked: started, lastRequest: previous?.lastRequest || null };
  const record = async (result, next = started + cooldown) => {
    state = { ...state, result, next };
    if (!dry) await save(state);
    return state;
  };
  let stage = 'snapshot';
  try {
    const generated = timestamp((await request(feed))?.generatedAt);
    if (!valid(generated) || generated > now()) throw Error();
    state.generated = generated;
    const due = generated + threshold;
    if (due > now()) return await record('fresh', due);
    stage = 'runs';
    const list = (await request(runs))?.workflow_runs;
    if (!Array.isArray(list) || !list.length ||
        list.some(r => r?.head_branch !== 'main' || !r.status ||
          !valid(timestamp(r.created_at)) || timestamp(r.created_at) > now())) throw Error();
    // Includes queued, waiting, running and unknown statuses. Never cancel.
    if (list.some(r => r.status !== 'completed')) return await record('active', started + minute);
    const latest = Math.max(...list.map(r => timestamp(r.created_at)));
    if (now() < latest + cooldown) return await record('cooldown', latest + cooldown);
    if (now() < started || now() - started > 30_000) throw Error();
    if (dry) return await record('due');
    stage = 'reserve';
    await record('pending', now() + cooldown);
    if (now() < started || now() - started > 30_000) throw Error();
    stage = 'dispatch';
    await request(workflow + '/dispatches', {
      ref: 'main', inputs: { force_digest: false, check_freshness: true }
    });
    state.lastRequest = now();
    return await record('requested', now() + cooldown);
  } catch {
    // Network failures and permission errors are never permission to assume
    // an idle workflow. Persist only bounded, non-sensitive diagnostics.
    return record(stage + '-unavailable', now() + (stage === 'dispatch' ? cooldown : minute));
  }
}
