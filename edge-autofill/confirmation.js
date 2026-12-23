// Isolated content script. Never reads form values or sends a click.
(() => {
  if (globalThis.__jpConfirmation === chrome.runtime.id) return;
  globalThis.__jpConfirmation = chrome.runtime.id;
  const prefix = 'jp-confirmed:';
  const store = chrome.storage.local;
  const ttl = 7 * 86400000;
  if (location.origin === 'https://gmphub.github.io') {
    if (!location.pathname.startsWith('/jobpilot/') || top !== self) return;
    chrome.runtime.onMessage.addListener((message,sender,reply) => {
      if (sender.id === chrome.runtime.id && !sender.tab && message?.type === 'jobpilot.selected-role') {
        reply({jobId:document.querySelector('.feed-aside [data-selected-role]')?.dataset.selectedRole});
      }
      return false;
    });
    function accepted(url, at) {
      return !window.dispatchEvent(new CustomEvent('jobpilot:employer-confirmed', {
        cancelable:true, detail:JSON.stringify({url,at})
      }));
    }
    function connect() {
      if (!chrome.runtime.id) return;
      const port = chrome.runtime.connect({name:'jobpilot.receipts'});
      port.onMessage.addListener(items => {
        for (const {id,url,at} of items) if (accepted(url,at)) port.postMessage({id});
      });
      port.onDisconnect.addListener(() => {
        if (chrome.runtime.id) setTimeout(connect,15000);
      });
    }
    connect();
    async function deliver() {
      const entries = await store.get(null);
      for (const [key, at] of Object.entries(entries)) {
        if (!key.startsWith(prefix)) continue;
        if (!Number.isFinite(at) || Date.now() - at > ttl) {
          await store.remove(key);
          continue;
        }
        if (accepted(key.slice(prefix.length), at)) await store.remove(key);
      }
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && Object.keys(changes).some(k => k.startsWith(prefix) && changes[k].newValue)) void deliver();
    });
    for (const name of ['jobpilot:receipts-ready','pageshow','focus']) window.addEventListener(name,deliver);
    void deliver();
    return;
  }

  const success = /^(?:thank you for applying|thanks for applying|application (?:submitted|received)|your application (?:was |has been )?(?:successfully )?(?:submitted|received)|we(?: have|['’]ve) received your application|you(?: have|['’]ve)? already applied(?: for(?: this (?:job|position|role))?)?)[.!]?$/i;
  let recorded = false, timer;
  function check() {
    if (recorded || document.hidden) return;
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible' &&
      !el.closest('[hidden],[aria-hidden=true],template,nav,footer');
    if ([...document.querySelectorAll('input[type=email],input[type=file],button[type=submit],[aria-invalid=true]')].some(visible)) return;
    const found = [...document.querySelectorAll('h1,h2,[role=heading],[role=status],[role=alert],h3')]
      .some(el => visible(el) && success.test(el.innerText.trim().replace(/\s+/g,' ')));
    if (!found) return;
    const url = new URL(location.href);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    const id = url.searchParams.get('jobSeqNo'), token = url.searchParams.get('token');
    url.search = url.hash = '';
    if (url.host === 'talent.aquent.com') {
      if (top !== self || !/^\/quick-apply\/\d+\/(?:start|submit|success|confirmation|thanks|thank-you)\/?$/.test(url.pathname)) return;
    } else if (url.hostname === 'careers.firstam.com') {
      if (!id || !/^[a-z0-9_-]+$/i.test(id)) return;
      url.searchParams.set('jobSeqNo',id);
    } else if (url.hostname.endsWith('.greenhouse.io')) {
      if (url.pathname === '/embed/job_app' && /^\d+$/.test(token)) url.searchParams.set('token',token);
      else if (!/\/jobs\/\d+/.test(url.pathname)) return;
    } else if (!['jobs.ashbyhq.com','jobs.lever.co'].includes(url.hostname) ||
               !/^\/[\w.-]+\/[\w-]+(?:\/|$)/.test(url.pathname)) {
      return;
    }
    recorded = true;
    const local = () => store.set({[prefix+url.href]:Date.now()});
    // Keep the original same-profile path as a fallback if the host is offline.
    chrome.runtime.sendMessage({type:'jobpilot.confirmed'}).then(
      result => { if (!result?.ok) void local(); }, local
    );
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(check, 400);
  }
  new MutationObserver(schedule).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','aria-hidden','class']});
  window.addEventListener('visibilitychange',schedule);
  schedule();
})();
