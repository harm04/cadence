'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Copy, Eye, EyeOff, KeyRound, Link2, Paperclip, Upload, X } from 'lucide-react';
import { STATUS_OPTIONS, type StatusOption } from '@/lib/status';
import { useShell } from '@/components/shell/ShellContext';
import {
  Avatar,
  Button,
  CellInput,
  Drawer,
  IconButton,
  Modal,
  Segmented,
  StatusChip,
  StatusSelect,
  Table,
  TableWrap,
  TBody,
  Td,
  Th,
  THead,
  Tabs,
  Toggle,
  Tooltip,
  Tr,
  useToast,
  ViewOnlyBadge,
} from '@/components/ui';

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="card mb-4">
      <div className="card-head">{title}</div>
      <div className="card-body pb-4 pt-3">
        {note ? <p className="m-0 mb-3 text-[11.5px] text-muted">{note}</p> : null}
        {children}
      </div>
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

const ALL_VALUES: StatusOption[] = [
  'Done',
  'Approved',
  'Ready',
  'Sent',
  'Due',
  'Pending',
  'Preparing',
  'Draft ready',
  'NA',
  'Not generated',
  'Redo',
  'Blocked',
  null,
];

type Filter = 'All' | 'Done' | 'Due' | 'NA' | 'Empty' | 'Overdue';

export function Gallery({ member }: { member: boolean }) {
  const { toast } = useToast();
  const { setTaskDrawerOpen, setPilotOpen } = useShell();
  const [tracker, setTracker] = useState<StatusOption>('Done');
  const [lead, setLead] = useState<StatusOption>('Pending');
  const [admin, setAdmin] = useState<StatusOption>(null);
  const [report, setReport] = useState<StatusOption>('Preparing');
  const [message, setMessage] = useState<StatusOption>('Draft ready');
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [tab, setTab] = useState('jiya');
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => setTaskDrawerOpen(drawer), [drawer, setTaskDrawerOpen]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <div className="max-w-[1100px]">
      <div className="page-head">
        <div>
          <h2 className="page-title">
            UI check
            {member ? <ViewOnlyBadge /> : null}
          </h2>
          <p className="page-sub">
            Every primitive in every state. Names and counts on this page are preview values.{' '}
            {member ? <Link href="/dev/ui">View as Admin</Link> : <Link href="/dev/ui?role=member">View as Team Member</Link>}
          </p>
        </div>
      </div>

      <Section title="Buttons" note="White background, 1px border, 6px radius. Primary has the dark #3C4150 border.">
        <Row>
          <Button variant="primary">Approve → Done</Button>
          <Button>Expand all phases</Button>
          <Button variant="quiet">Cancel</Button>
          <Button variant="danger">Eliminate from table</Button>
          <Button variant="primary" icon={<Upload aria-hidden="true" />}>
            Upload report
          </Button>
          <Button size="sm">+ Add link</Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
        </Row>
      </Section>

      <Section title="Icon buttons" note="26x26, tooltip from the label on hover and keyboard focus. Copy shows Copied for 1.6s.">
        <Row>
          <span className="pwv font-mono text-[12px] text-ink-2">{shown ? 'Kp7rTz4mQx2w' : '••••••••••'}</span>
          <IconButton
            label={shown ? 'Hide password' : 'Show password'}
            icon={shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            onClick={() => setShown((s) => !s)}
          />
          <IconButton
            label={copied ? 'Copied' : 'Copy password'}
            success={copied}
            tooltipOpen={copied}
            icon={<Copy aria-hidden="true" />}
            onClick={() => setCopied(true)}
          />
          <IconButton label="Change password" icon={<KeyRound aria-hidden="true" />} />
          <IconButton label="Share from Cadence" icon={<Link2 aria-hidden="true" />} />
          <IconButton label="Attach file" icon={<Paperclip aria-hidden="true" />} />
          <IconButton label="Remove" icon={<X aria-hidden="true" />} disabled />
        </Row>
      </Section>

      <Section
        title="Status chips (read-only)"
        note="5px radius, 3px 9px padding, 11.5px / 600. No chevron when read-only. Empty shows - with a dashed border."
      >
        <Row>
          {ALL_VALUES.map((v) => (
            <StatusChip key={v ?? 'empty'} value={v} />
          ))}
        </Row>
      </Section>

      <Section
        title="Status chips (open a menu)"
        note="Same chip as a button with the 9px chevron, as in Tracker cells and the task drawer."
      >
        <Row>
          {(['Done', 'Due', 'NA', 'Redo', null] as StatusOption[]).map((v) => (
            <StatusChip key={v ?? 'empty'} value={v} label="Tracker status" onOpen={() => toast(`Status menu for ${v ?? 'not marked'}`)} />
          ))}
        </Row>
      </Section>

      <Section
        title="Status selects (editable)"
        note="Native select, appearance none, colours follow the current value. Disabled selects lose the chevron."
      >
        <div className="grid grid-cols-[150px_1fr] items-center gap-x-4 gap-y-3 text-[12px]">
          <span className="text-muted">Tracker</span>
          <Row>
            <StatusSelect label="Tracker status" value={tracker} options={STATUS_OPTIONS.tracker} onChange={setTracker} />
            <StatusSelect label="Tracker status (view only)" value={tracker} options={STATUS_OPTIONS.tracker} disabled />
          </Row>
          <span className="text-muted">Lead</span>
          <Row>
            <StatusSelect label="Lead approval" value={lead} options={STATUS_OPTIONS.lead} onChange={setLead} />
            <StatusSelect label="Lead approval (view only)" value={lead} options={STATUS_OPTIONS.lead} disabled />
          </Row>
          <span className="text-muted">Admin</span>
          <Row>
            <StatusChip editable label="Admin approval" value={admin} options={STATUS_OPTIONS.admin} onChange={setAdmin} />
            <StatusSelect label="Admin approval (view only)" value={admin} options={STATUS_OPTIONS.admin} disabled />
          </Row>
          <span className="text-muted">Report status</span>
          <Row>
            <StatusSelect label="Report status" value={report} options={STATUS_OPTIONS.report} onChange={setReport} />
          </Row>
          <span className="text-muted">Weekly message</span>
          <Row>
            <StatusSelect label="Weekly message status" value={message} options={STATUS_OPTIONS.message} onChange={setMessage} />
          </Row>
        </div>
      </Section>

      <Section title="Toggle, avatar, badges, tooltip">
        <Row>
          <Toggle label="Client-visible" checked={on} onChange={setOn} />
          <Toggle label="Hide from client" checked={off} onChange={setOff} />
          <Toggle label="Admin (locked)" checked disabled />
          <span className="mx-2 h-5 w-px bg-line" aria-hidden="true" />
          <Avatar name="Admin" color="#5B2EFF" />
          <Avatar name="Member 5" color="#137333" size="sm" />
          <ViewOnlyBadge />
          <b className="ub">3</b>
          <Tooltip content="Opens the cell's drawer">
            <a href="#tooltip">Hover or focus me</a>
          </Tooltip>
        </Row>
      </Section>

      <Section title="Segmented filter and tabs">
        <Segmented<Filter>
          label="Status filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'All', label: 'All tasks', count: 309 },
            { value: 'Done', label: 'Done', count: 41, dot: 'done' },
            { value: 'Due', label: 'Due', count: 12, dot: 'due' },
            { value: 'NA', label: 'NA', count: 3, dot: 'na' },
            { value: 'Empty', label: 'Not marked', count: 253, dot: 'empty' },
            { value: 'Overdue', label: 'Overdue', count: 2, dot: 'late' },
          ]}
        />
        <div className="mt-4">
          <Tabs
            label="Weekly tables"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'admin', label: 'Admin', count: 65 },
              { value: 'member5', label: 'Member 5', count: 46 },
              { value: 'member4', label: 'Member 4', count: 51 },
              { value: 'member2', label: 'Member 2 / Member 3', count: 68 },
              { value: 'member1', label: 'Member 1', count: 38 },
            ]}
          />
        </div>
      </Section>

      <Section
        title="Table"
        note="Sticky #F6F7F9 header, hairline borders, about 40px rows, even rows #FCFCFD. Inline cells look like text until hover or focus."
      >
        <TableWrap className="max-h-[260px]">
          <Table>
            <THead>
              <Tr>
                <Th>Deadline</Th>
                <Th>Client</Th>
                <Th>Task</Th>
                <Th>Tracker</Th>
                <Th>Lead</Th>
                <Th>Admin</Th>
              </Tr>
            </THead>
            <TBody>
              {[
                ['24 Nov', 'Northshore', 'Image Submission', 'Done', 'Approved', 'Approved'],
                ['25 Nov', 'Maplewood', 'Business Listing', 'Due', 'Pending', null],
                ['26 Nov', 'Harbor Lights', 'Blog Posting', 'Due', 'Redo', null],
                ['27 Nov', 'Cedar Hill', 'Forum', null, null, null],
                ['28 Nov', 'Demo Client 18', 'Profile Creation', 'NA', null, null],
                ['29 Nov', 'Demo Client 17', 'Social Bookmarking', 'Done', 'Approved', 'Approved'],
              ].map(([d, c, t, s, l, a]) => (
                <Tr key={`${c}-${t}`}>
                  <Td muted>{d}</Td>
                  <Td bold>{c}</Td>
                  <Td>
                    <CellInput aria-label={`Task name for ${c}`} defaultValue={t ?? ''} disabled={member} />
                  </Td>
                  <Td>
                    <StatusChip value={s ?? null} />
                  </Td>
                  <Td>
                    <StatusSelect label={`Lead approval for ${c}`} value={l ?? null} options={STATUS_OPTIONS.lead} disabled={member} />
                  </Td>
                  <Td>
                    <StatusSelect label={`Admin approval for ${c}`} value={a ?? null} options={STATUS_OPTIONS.admin} disabled={member} />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Section>

      <Section
        title="Overlays"
        note="Modal and drawer close with Esc. Open the drawer, then Pilot: Pilot sits directly left of the drawer."
      >
        <Row>
          <Button onClick={() => setModal(true)}>Open modal</Button>
          <Button onClick={() => setDrawer(true)}>Open task drawer</Button>
          <Button onClick={() => setPilotOpen(true)}>Open Pilot</Button>
          <Button onClick={() => toast('Harbor Lights assigned to Member 5 · added to Member 5’s weekly table')}>Toast</Button>
          <Button
            onClick={() => toast('PXL-030 added · now on top of the Tracker', { action: { label: 'View', onClick: () => undefined } })}
          >
            Toast with action
          </Button>
          <Button onClick={() => toast('Add a PDF or a Google Drive link', { tone: 'error' })}>Error toast</Button>
        </Row>
      </Section>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Assigned projects · Member 5"
        titleAside="15 of 29 clients"
        footer={
          <>
            <Button variant="quiet" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setModal(false)}>
              Done
            </Button>
          </>
        }
      >
        <label className="fl" htmlFor="dev-modal-search">
          Search
        </label>
        <input id="dev-modal-search" className="inp" placeholder="Search clients" data-autofocus />
      </Modal>

      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        eyebrow={
          <>
            <span className="text-link">PXL-024</span> / TASK-046 · P2 · Launch & optimization
          </>
        }
        title="Image Submission"
        subtitle="Northshore · Restaurant"
        footer={
          <>
            <Button variant="quiet">Mark it as due</Button>
            <Button variant="danger">Eliminate from table</Button>
            <div className="flex-1" />
            <Button variant="primary">Approve → Done</Button>
          </>
        }
      >
        <div className="flex items-center gap-2">
          <StatusChip value={tracker} label="Tracker status" onOpen={() => toast('Status menu')} />
        </div>
        <div className="mt-4 grid grid-cols-[118px_1fr] overflow-hidden rounded-card border border-line text-[12px]">
          <div className="bg-even px-[10px] py-2 font-semibold text-muted">Lead</div>
          <div className="px-[10px] py-[6px]">
            <StatusSelect label="Lead approval" value={lead} options={STATUS_OPTIONS.lead} onChange={setLead} />
          </div>
          <div className="border-t border-line-soft bg-even px-[10px] py-2 font-semibold text-muted">Admin</div>
          <div className="border-t border-line-soft px-[10px] py-[6px]">
            <StatusSelect label="Admin approval" value={admin} options={STATUS_OPTIONS.admin} onChange={setAdmin} />
          </div>
          <div className="border-t border-line-soft bg-even px-[10px] py-2 font-semibold text-muted">Client-visible</div>
          <div className="border-t border-line-soft px-[10px] py-[6px]">
            <Toggle label="Client-visible" checked={on} onChange={setOn} />
          </div>
        </div>
      </Drawer>
    </div>
  );
}
