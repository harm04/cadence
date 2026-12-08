/** Calendar invites (RFC 5545). Times are written in UTC; SEQUENCE rises on every change; CANCEL uses the same UID. */
export interface IcsInput {
  uid: string;
  sequence: number;
  method: 'REQUEST' | 'CANCEL';
  start: Date;
  durationMin: number;
  summary: string;
  description?: string;
  location?: string;
  organizer: { email: string; name?: string };
  attendees: { email: string; name?: string }[];
  now?: Date;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines folded at 75 octets. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > 75) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function buildIcs(i: IcsInput): string {
  const end = new Date(i.start.getTime() + i.durationMin * 60_000);
  const cn = (p: { email: string; name?: string }) => (p.name ? `;CN=${esc(p.name).replace(/:/g, ' ')}` : '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cadence//Hiring//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${i.method}`,
    'BEGIN:VEVENT',
    `UID:${i.uid}`,
    `SEQUENCE:${i.sequence}`,
    `DTSTAMP:${stamp(i.now ?? new Date())}`,
    `DTSTART:${stamp(i.start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(i.summary)}`,
    ...(i.description ? [`DESCRIPTION:${esc(i.description)}`] : []),
    ...(i.location ? [`LOCATION:${esc(i.location)}`] : []),
    `ORGANIZER${cn(i.organizer)}:mailto:${i.organizer.email}`,
    ...i.attendees.map((a) => `ATTENDEE${cn(a)};ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${a.email}`),
    `STATUS:${i.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
