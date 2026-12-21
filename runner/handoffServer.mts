import { createServer, type Server } from 'node:http';

export type RunnerHandoffServerState = 'started' | 'signin-required' | 'acknowledged' | 'missing-job' | 'error';

export interface RunnerHandoffStatus {
  jobId: string;
  nonce: string;
  state: RunnerHandoffServerState;
  detail: string;
  updatedAt: string;
}

export const RUNNER_HANDOFF_PORT = 32177;
const JOBPILOT_ORIGIN = 'https://gmphub.github.io';
const NONCE_PATTERN = /^[a-zA-Z0-9-]{8,120}$/;

function cors(res: import('node:http').ServerResponse, origin?: string) {
  if (origin === JOBPILOT_ORIGIN || origin === 'http://localhost:5173' || origin === 'http://127.0.0.1:5173') {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  // Required by Chromium when a public HTTPS page polls a loopback listener.
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Cache-Control', 'no-store');
}

function validIdentity(jobId: string, nonce: string) {
  return !!jobId && jobId.length <= 500 && NONCE_PATTERN.test(nonce);
}

/**
 * A loopback-only, nonce-bound status channel. It carries no credentials or form data:
 * the public JobPilot page can learn only whether its exact Runner handoff started,
 * reached the signed-in desk, or hit a specific startup blocker.
 */
export function createRunnerHandoffServer(port = RUNNER_HANDOFF_PORT) {
  const states = new Map<string, RunnerHandoffStatus>();
  const key = (jobId: string, nonce: string) => jobId + '\\u0000' + nonce;
  const setState = (jobId: string, nonce: string, state: RunnerHandoffServerState, detail: string) => {
    if (!validIdentity(jobId, nonce)) return;
    states.set(key(jobId, nonce), { jobId, nonce, state, detail: detail.slice(0, 500), updatedAt: new Date().toISOString() });
  };

  const server: Server = createServer((req, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    cors(res, origin);
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'invalid-url' }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/jobpilot-runner/status') {
      const jobId = url.searchParams.get('jobId') ?? '';
      const nonce = url.searchParams.get('nonce') ?? '';
      if (!validIdentity(jobId, nonce)) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'invalid-identity' }));
        return;
      }
      const status = states.get(key(jobId, nonce));
      if (!status) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ state: 'pending' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(status));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/jobpilot-runner/state') {
      // This endpoint is reachable only over 127.0.0.1; it lets a second runner
      // process publish into the first process's listener if the fixed port is busy.
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
        if (body.length > 3000) req.destroy();
      });
      req.on('end', () => {
        try {
          const value = JSON.parse(body) as Partial<RunnerHandoffStatus>;
          if (!value.jobId || !value.nonce || !value.state || !validIdentity(value.jobId, value.nonce)) {
            res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'invalid-state' }));
            return;
          }
          setState(value.jobId, value.nonce, value.state, value.detail ?? '');
          res.writeHead(204).end();
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'invalid-json' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'not-found' }));
  });

  let listeningPort = port;
  const ready = new Promise<number>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        // Another JobPilot Runner owns the listener. State updates can be POSTed to it.
        resolve(port);
      } else reject(error);
    });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      listeningPort = typeof address === 'object' && address ? address.port : port;
      server.unref();
      resolve(listeningPort);
    });
  });

  const publish = async (jobId: string, nonce: string, state: RunnerHandoffServerState, detail: string) => {
    await ready;
    if (server.listening) {
      setState(jobId, nonce, state, detail);
      return;
    }
    const response = await fetch(`http://127.0.0.1:${listeningPort}/jobpilot-runner/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, nonce, state, detail })
    });
    if (!response.ok) throw new Error(`Could not publish Runner status (${response.status}).`);
  };

  return {
    server,
    ready,
    publish,
    close: () => new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    })
  };
}
