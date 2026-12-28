import type { Page as BrowserRunPage } from '@cloudflare/playwright';
import { runAgentForm, type FormTransport } from '../runner/agentForms.mts';
import { posting } from '../src/lib/posting';
import { slugMatchesCompany } from '../src/lib/verifiedEmployerLinks';

type Page = Parameters<typeof runAgentForm>[0];
type Options = Parameters<typeof runAgentForm>[1];
type Result = Awaited<ReturnType<typeof runAgentForm>>;
const blocked: Result = { state:'blocked', reason:'A fresh isolated browser and verified employer posting are required.' };
const locked: Result = { state:'uncertain', reason:'Attempt reserved. Verify employer receipt before any further action.' };

// Strict entry URLs. Even legitimate redirects to a different tenant, identity
// provider or third-party application form require another verification path.
function verified(raw: string, company: string) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href !== raw ||
      url.hash || url.search || !slugMatchesCompany(url,company)) return;
  const job = posting(raw);
  if (job?.site === 'greenhouse' && /^\/[\w.-]+\/jobs\/\d+$/.test(url.pathname)) return job;
  if (job && (job.site === 'ashby' || job.site === 'lever') &&
    /^\/[\w.-]+\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/(?:application|apply))?$/i.test(url.pathname)) return job;
}

/** One new, disposable Browser Run context per role. The caller blocks service
 * workers at context creation and supplies inspectSource from the extension build.
 * No browser-global binding, page callbacks, worker eval or extension privileges. */
export async function runCloudForm(target: Page | BrowserRunPage, options: Options, inspectSource: string): Promise<Result> {
  // The two Playwright packages have distinct handle types. Cloud code uses
  // only CDP and page lifecycle methods, never those handles.
  const page = target as BrowserRunPage;
  let reserved = false;
  let invalid = false;
  const close = () => page.close({runBeforeUnload:false}).catch(() => {});
  const stop = () => { invalid = true; void close(); };
  try {
    const expected = verified(options.url, options.company);
    if (!expected || !options.title.trim() || !inspectSource.startsWith('async function inspect(cmd) {') ||
        page.url() !== 'about:blank' || page.context().pages().length !== 1) return blocked;
    const origin = new URL(options.url).origin;
    function sameOrigin(raw: string) {
      try {
        const url = new URL(raw);
        return url.origin === origin && url.protocol === 'https:' && !url.username && !url.password;
      } catch { return false; }
    }
    const sameJob = (raw: string) => sameOrigin(raw) && verified(raw, options.company)?.key === expected.key;
    const context = page.context();
    const session = await context.newCDPSession(page);
    context.on('page', other => { void other.close().catch(() => {}); stop(); });
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && !sameJob(frame.url())) stop();
    });
    // Browser routing covers popups and workers. CDP additionally checks each
    // redirect hop, which Playwright's own route handler does not see.
    await context.routeWebSocket('**/*', ws => ws.close());
    await context.route('**/*', route => {
      const request = route.request();
      if (request.isNavigationRequest() && !sameJob(request.url())) {
        stop();
        return route.abort().catch(() => {});
      }
      return sameOrigin(request.url()) ? route.fallback() : route.abort();
    });
    await session.send('Network.setBypassServiceWorker', {bypass:true});
    session.on('Fetch.requestPaused', event => {
      const { requestId, request, resourceType } = event;
      const allowed = sameOrigin(request.url) && (resourceType !== 'Document' || sameJob(request.url));
      if (allowed) void session.send('Fetch.continueRequest', {requestId}).catch(stop);
      else {
        void session.send('Fetch.failRequest', {requestId,errorReason:'BlockedByClient'}).catch(() => {});
        if (resourceType === 'Document') stop();
      }
    });
    await session.send('Fetch.enable', {patterns:[{urlPattern:'*',requestStage:'Request'}]});

    const worldName = 'jobpilot-' + crypto.randomUUID();
    const worlds = new Map<number, {frame:string; uid:string}>();
    session.on('Runtime.executionContextCreated', ({context: ctx}) => {
      const aux = ctx.auxData as {isDefault?:boolean; frameId?:string; type?:string} | undefined;
      if (ctx.name === worldName && ctx.uniqueId && aux?.type === 'isolated' && aux.isDefault === false && aux.frameId)
        worlds.set(ctx.id,{ frame:aux.frameId, uid:ctx.uniqueId });
    });
    session.on('Runtime.executionContextDestroyed', e => worlds.delete(e.executionContextId));
    session.on('Runtime.executionContextsCleared', () => worlds.clear());
    await session.send('Runtime.enable');
    // No answer, label or URL is interpolated into executable code. Bind the
    // isolated world by process-unique ID so a navigation cannot reuse it.
    const functionDeclaration = 'function(command, expectedURL) {' +
      'if (self !== top || !isSecureContext || location.href !== expectedURL) return false;' +
      'return (' + inspectSource + ')(command); }';
    const send: FormTransport = async command => {
      const {frameTree:{frame}} = await session.send('Page.getFrameTree');
      const current = page.url();
      if (invalid || frame.parentId || !sameJob(current) || !sameJob(frame.url) ||
        (command.mode === 'submit' && !reserved)) throw Error('Invalid employer document');
      const { executionContextId } = await session.send('Page.createIsolatedWorld', {frameId:frame.id,worldName});
      const isolated = worlds.get(executionContextId);
      if (!isolated || isolated.frame !== frame.id || invalid) throw Error('Isolated context unavailable');
      const response = await session.send('Runtime.callFunctionOn', {
        uniqueContextId:isolated.uid, functionDeclaration,
        arguments:[{value:command},{value:current}], returnByValue:true, awaitPromise:true
      });
      if (response.exceptionDetails || invalid) throw Error('Isolated command interrupted');
      return response.result.value;
    };
    const result = await runAgentForm(target as Page, {
      ...options,
      reserve: async () => {
        if (invalid || reserved || !sameJob(page.url())) throw Error('Invalid reservation');
        await options.reserve();
        reserved = true;
      }
    }, send);
    return invalid ? (reserved ? locked : blocked) : result;
  } catch {
    return reserved ? locked : blocked;
  } finally {
    await close();
  }
}
