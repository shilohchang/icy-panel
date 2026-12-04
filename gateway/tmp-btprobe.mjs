import https from 'node:https';
import dns from 'node:dns/promises';

const BASE = 'https://slenap.hishch.com:17098/2a198157';
const PATH = '/system';

console.log('dns:', await dns.lookup('slenap.hishch.com', { all: true }));

function call(family) {
  const url = new URL(BASE + PATH);
  const payload = 'request_time=1&request_token=1&action=GetSystemTotal';
  return new Promise((resolve) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'POST',
        family,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(payload),
          Accept: 'application/json',
          'User-Agent': 'IcyPanel-Gateway/1.0',
        },
        timeout: 10000,
      },
      (res) => {
        let buf = '';
        res.on('data', (d) => (buf += d));
        res.on('end', () => resolve({ family: family ?? 'auto', status: res.statusCode, body: buf.slice(0, 160) }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ family: family ?? 'auto', error: e.message }));
    req.end(payload);
  });
}

console.log('auto:', await call(undefined));
console.log('ipv4:', await call(4));
