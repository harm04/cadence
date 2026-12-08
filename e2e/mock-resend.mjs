// A fake Resend for the Hiring end-to-end tests. Local only: nothing here leaves this machine.
import { createServer } from 'node:http';

const state = { verified: false, domain: null, emails: [], n: 0 };
const records = () => [
  { record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.example.test', priority: 10, status: state.verified ? 'verified' : 'pending' },
  { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=MOCKKEY', status: state.verified ? 'verified' : 'pending' },
];
const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const url = req.url ?? '';
    if (url === '/__log') return send(res, 200, { emails: state.emails, verified: state.verified, domain: state.domain });
    if (url === '/__reset') {
      state.verified = false;
      state.domain = null;
      state.emails = [];
      return send(res, 200, {});
    }
    if (url === '/__verify') {
      state.verified = true;
      return send(res, 200, {});
    }
    if (req.method === 'GET' && url === '/domains') return send(res, 200, { data: state.domain ? [{ id: 'dom_mock', name: state.domain }] : [] });
    if (req.method === 'POST' && url === '/domains') {
      state.domain = body.name;
      return send(res, 200, { id: 'dom_mock', name: body.name, status: 'not_started', records: records() });
    }
    if (req.method === 'GET' && url === '/domains/dom_mock') return send(res, 200, { id: 'dom_mock', status: state.verified ? 'verified' : 'pending', records: records() });
    if (req.method === 'POST' && url === '/domains/dom_mock/verify') return send(res, 200, { id: 'dom_mock' });
    if (req.method === 'POST' && url === '/emails') {
      if (req.headers.authorization === 'Bearer bad') return send(res, 401, {});
      state.n += 1;
      state.emails.push({ id: `em_mock_${state.n}`, from: body.from, to: body.to, subject: body.subject, text: body.text, html: body.html ?? null, attachments: (body.attachments ?? []).map((a) => a.filename), attachmentDetails: (body.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.content_type ?? null, bytes: Buffer.from(a.content ?? '', 'base64').length, startsWith: Buffer.from(a.content ?? '', 'base64').subarray(0, 5).toString('latin1') })), replyTo: body.reply_to ?? null });
      return send(res, 200, { id: `em_mock_${state.n}` });
    }
    return send(res, 404, {});
  });
}).listen(4010, '127.0.0.1');
