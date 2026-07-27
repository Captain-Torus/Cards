// Posts a real multipart upload against the real route. node server/upload-test.js
// Refuses to run unless pointed at a throwaway database.
if (!process.env.FACES_DB) {
  console.error('\n  Refusing to run: FACES_DB is not set.\n' +
    '  These tests wipe their database. Run them with `npm test`, which\n' +
    '  points them at a throwaway file, never your real cards.\n');
  process.exit(1);
}

import http from 'node:http';
import { createApp, errorHandler } from './app.js';

const app = createApp();
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const port = server.address().port;

// A 1x1 PNG.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function upload(filename, mime, buf) {
  const b = '----faces' + Math.random().toString(36).slice(2);
  const head = Buffer.from(
    `--${b}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\n` +
    `Content-Type: ${mime}\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${b}--\r\n`);
  const body = Buffer.concat([head, buf, tail]);

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/api/upload', method: 'POST', headers: {
        'content-type': `multipart/form-data; boundary=${b}`,
        'content-length': body.length,
        'x-user-id': '1',
      } },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve({ status: res.statusCode, body: d }));
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

console.log('png  ->', JSON.stringify(await upload('shot.png', 'image/png', png)));
console.log('jpeg ->', JSON.stringify(await upload('a b&c!.jpeg', 'image/jpeg', png)));
console.log('txt  ->', JSON.stringify(await upload('evil.txt', 'text/plain', Buffer.from('nope'))));
console.log('10MB ->', JSON.stringify(await upload('retina-shot.png', 'image/png', Buffer.alloc(10 * 1024 * 1024))));
console.log('25MB ->', JSON.stringify(await upload('huge.png', 'image/png', Buffer.alloc(25 * 1024 * 1024))));

server.close();
