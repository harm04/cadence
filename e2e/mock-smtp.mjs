// A fake SMTP server for the Hiring end-to-end tests. Local only: nothing here leaves this machine.
// SMTP on 127.0.0.1:4025, control over HTTP on 127.0.0.1:4026 (/__log, /__reset, /__reject-next).
// It accepts AUTH PLAIN or LOGIN only for the fake app password below; every other password gets 535.
import { createServer } from 'node:http';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';

const PASSWORD = 'test-app-password-0000';
const state = { messages: [], rejectNext: 0, logins: 0 };

const smtp = new SMTPServer({
  authOptional: false,
  allowInsecureAuth: true,
  disabledCommands: ['STARTTLS'],
  authMethods: ['PLAIN', 'LOGIN'],
  onAuth(auth, _session, cb) {
    if (auth.password === PASSWORD) {
      state.logins += 1;
      return cb(null, { user: auth.username });
    }
    return cb(Object.assign(new Error('Invalid credentials'), { responseCode: 535 }));
  },
  onData(stream, session, cb) {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', async () => {
      if (state.rejectNext > 0) {
        state.rejectNext -= 1;
        return cb(Object.assign(new Error('Message rejected'), { responseCode: 550 }));
      }
      try {
        const mail = await simpleParser(Buffer.concat(chunks));
        const addr = (a) => (a ? (Array.isArray(a) ? a : [a]).flatMap((x) => x.value.map((v) => v.address)) : []);
        state.messages.push({
          authUser: session.user ?? null,
          from: mail.from?.text ?? null,
          fromAddress: addr(mail.from)[0] ?? null,
          to: addr(mail.to),
          replyTo: addr(mail.replyTo)[0] ?? null,
          subject: mail.subject ?? null,
          text: mail.text ?? null,
          html: typeof mail.html === 'string' ? mail.html : null,
          messageId: mail.messageId ?? null,
          attachments: mail.attachments.map((a) => {
            const ct = a.headers.get('content-type');
            const full = ct && typeof ct === 'object' ? [ct.value, ...Object.entries(ct.params ?? {}).map(([k, v]) => `${k}=${v}`)].join('; ') : a.contentType;
            return { filename: a.filename ?? null, contentType: a.contentType, contentTypeFull: full, bytes: a.size, startsWith: a.content.subarray(0, 5).toString('latin1') };
          }),
        });
        cb();
      } catch {
        cb(Object.assign(new Error('Could not read the message'), { responseCode: 451 }));
      }
    });
  },
});
smtp.on('error', () => {});
smtp.listen(4025, '127.0.0.1');

createServer((req, res) => {
  const send = (body) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.url === '/__log') return send({ messages: state.messages, logins: state.logins });
  if (req.url === '/__reset') {
    state.messages = [];
    state.rejectNext = 0;
    state.logins = 0;
    return send({});
  }
  if (req.url === '/__reject-next') {
    state.rejectNext += 1;
    return send({});
  }
  res.writeHead(404);
  res.end();
}).listen(4026, '127.0.0.1');
