#!/usr/bin/env node
// TCP proxy that delays every chunk in both directions: a local Postgres answers in well under a
// millisecond, a hosted one (Render to Neon) adds a network round trip to every statement, and the
// pool queue behind those round trips is what a traffic peak hits first.
//   node latency-proxy.mjs <listen port> <target port> <one-way delay ms>
// One-way delay D adds 2 × D to every round trip. Listens on 127.0.0.1 only and forwards to
// 127.0.0.1 only (the disposable CI database). Started by tests/ci/run-e2e-local.sh when
// NF_DB_LATENCY_MS is set (tests/load/README.md).
import net from 'node:net';

const [listenPort, targetPort, delayMs] = process.argv.slice(2).map(Number);
if (![listenPort, targetPort, delayMs].every(Number.isFinite) || delayMs < 0) {
  console.error('usage: latency-proxy.mjs <listen port> <target port> <one-way delay ms>');
  process.exit(2);
}

// Chunks leave in arrival order: each is released `delayMs` after it arrived, never before the
// chunk in front of it.
const pipeDelayed = (from, to) => {
  let lastRelease = 0;
  from.on('data', chunk => {
    const release = Math.max(Date.now() + delayMs, lastRelease);
    lastRelease = release;
    setTimeout(() => {
      if (!to.destroyed) to.write(chunk);
    }, release - Date.now());
  });
  from.on('end', () => setTimeout(() => to.end(), Math.max(0, lastRelease - Date.now()) + delayMs));
  from.on('error', () => to.destroy());
  from.on('close', () => setTimeout(() => to.destroy(), Math.max(0, lastRelease - Date.now()) + delayMs + 50));
};

const server = net.createServer(client => {
  const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
  client.setNoDelay(true);
  upstream.setNoDelay(true);
  pipeDelayed(client, upstream);
  pipeDelayed(upstream, client);
});
server.listen(listenPort, '127.0.0.1', () => {
  console.log(`latency-proxy: 127.0.0.1:${listenPort} -> 127.0.0.1:${targetPort}, +${delayMs} ms each way`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
  process.on(signal, () => setTimeout(() => process.exit(0), 500).unref());
}
