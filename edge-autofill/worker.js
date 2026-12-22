// Runs in the JobPilot service worker, never in the employer's page world.
(() => {
  const sites = new Map([
    ['careers.firstam.com', /^\/apply\/?$/],
    ['jobs.lever.co', /^\/[^/]+\/[^/]+\/apply\/?$/],
    ['jobs.ashbyhq.com', /^\/[^/]+\/[^/]+\/application\/?$/],
    ['boards.greenhouse.io', /^(?:\/[^/]+\/jobs\/\d+|\/embed\/job_app)\/?$/],
    ['job-boards.greenhouse.io', /^(?:\/[^/]+\/jobs\/\d+|\/embed\/job_app)\/?$/],
    ['my.greenhouse.io', /^\/jobs\/\d+\/apply\/?$/]
  ]);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'jobpilot.autofill') return false;
    if (sender.id !== chrome.runtime.id || !sender.tab?.active || !sender.url || !Number.isInteger(sender.frameId)) return false;
    const url = new URL(sender.url);
    if (url.protocol !== 'https:' || !sites.get(url.host)?.test(url.pathname)) return false;
    const job = url.host === 'careers.firstam.com' ? url.searchParams.get('jobSeqNo') : url.pathname;
    if (!job) return false;
    chrome.runtime.sendNativeMessage('com.jobpilot.host', {
      type: 'application.auto', site: url.host, job, file: message.file === true
    }).then(reply, () => reply({error:'host-unavailable'}));
    return true;
  });
})();
