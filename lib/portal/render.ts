import { cadenceMarkSvg } from '@/lib/brand/mark';
import { CLIENT_SITE_CSS, CLIENT_SITE_OVERRIDES } from './css';
import type { DoneRow, PortalModel, PortalStatus, ReportRow } from './model';

/**
 * HTML for the client portal, matching the Pixelizt Client Site v3 markup
 * from the prototype (spec 2.7). Every value from the database is escaped.
 */

export function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CHIP: Record<PortalStatus, string> = {
  Done: 'chip-done',
  'In progress': 'chip-progress',
  Planned: 'chip-planned',
  Preparing: 'chip-preparing',
  Sent: 'chip-done',
  Ready: 'chip-done',
};

function chip(status: PortalStatus): string {
  return `<span class="chip ${CHIP[status] ?? 'chip-other'}">${esc(status)}</span>`;
}

type Cell = string | { html: string; attrs?: string };
type Col = [label: string, width: string, cls?: string];

function table(cols: Col[], rows: { cells: Cell[]; attrs?: string }[], empty: string): string {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  const head = cols.map((c) => `<th scope="col">${esc(c[0])}</th>`).join('');
  const body = rows
    .map(
      (r) =>
        `<tr${r.attrs ? ` ${r.attrs}` : ''}>${r.cells
          .map((v, i) => {
            const col = cols[i] ?? ['', ''];
            const html = typeof v === 'string' ? v : v.html;
            const extra = typeof v === 'string' ? '' : (v.attrs ?? '');
            return `<td data-label="${esc(col[0])}"${col[2] ? ` class="${col[2]}"` : ''}${extra ? ` ${extra}` : ''}>${html}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  return `<div class="tbl-wrap"><table class="tbl"><colgroup>${cols
    .map((c) => `<col style="width:${c[1]}">`)
    .join('')}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** Work Log proof: the first links (up to 3), then "+N more" which opens Live Links filtered by service. */
function proofCell(d: DoneRow): string {
  if (!d.links.length) return link(undefined);
  const shown = d.links.slice(0, 3).map((u) => link(u)).join('<br>');
  const more = d.links.length - 3;
  return more > 0
    ? `${shown}<br><button type="button" class="lnk" data-goto="live-links" data-svc="${esc(d.service)}">+${more} more</button>`
    : shown;
}

function link(url: string | undefined): string {
  if (!url) return '<span class="dash">-</span>';
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // keep the raw value
  }
  return `<a class="lnk" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">${esc(host)}</a>`;
}

export interface PortalRenderOptions {
  /** Shown as "Signed in as ...". */
  signedInAs: string;
  /** Builds the link for a report file: "/p/report/ID". */
  reportHref: (id: string, download: boolean) => string;
  /** Real portal: sign out posts here. Preview: null (button does nothing). */
  signOutAction: string | null;
  /** Reload the data every few minutes ("Updates automatically"). */
  autoRefresh: boolean;
}

function doneRow(d: DoneRow): string[] {
  return [esc(d.date), esc(d.service), `${esc(d.task)} completed`, chip('Done')];
}

function reportActions(r: ReportRow, o: PortalRenderOptions): string {
  if (r.kind === 'message') {
    return `<div class="rep-actions"><button type="button" class="btn btn-ghost" data-msg="${esc(r.id)}" aria-expanded="false">View</button></div>`;
  }
  if (r.hasFile) {
    return `<div class="rep-actions"><a class="btn btn-primary" href="${esc(o.reportHref(r.id, false))}" target="_blank" rel="noopener">View PDF</a><a class="btn btn-ghost" href="${esc(o.reportHref(r.id, true))}">Download</a></div>`;
  }
  return `<div class="rep-actions"><a class="btn btn-primary" href="${esc(o.reportHref(r.id, false))}" target="_blank" rel="noopener">Open report</a></div>`;
}

function header(name: string, lastUpdated: string | null): string {
  return `<header class="top"><div class="brand">${cadenceMarkSvg()}<div class="brand-copy"><div class="brand-name">PIXELIZT</div><div class="brand-tag">CLIENT VIEW</div></div></div><div class="head-text"><h1 class="head-title"><span>${esc(
    name,
  )}</span> - Your work tracker</h1><p class="head-sub">View only · Updates automatically${
    lastUpdated ? ` · <span id="lastUpdated">Last updated ${esc(lastUpdated)}</span>` : ''
  }</p></div><div class="live"><span class="dot"></span>LIVE</div></header>`;
}

function doc(title: string, body: string, bodyAttrs = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="alternate icon" href="/favicon.ico"><title>${esc(
    title,
  )}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700&family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet"><style>${CLIENT_SITE_CSS}${CLIENT_SITE_OVERRIDES}</style></head><body${bodyAttrs}>${body}</body></html>`;
}

const PORTAL_SCRIPT = `(function(){
function tabs(){document.querySelectorAll('[data-tab]').forEach(function(b){b.onclick=function(){show(b.dataset.tab);scrollTo(0,0)}});document.querySelectorAll('[data-goto]').forEach(function(b){b.onclick=function(){show(b.dataset.goto);var ps=document.querySelectorAll('#panel-'+b.dataset.goto+' .pill');for(var i=0;i<ps.length;i++){if(ps[i].dataset.filter===b.dataset.svc){ps[i].click();break}}scrollTo(0,0)}})}
function show(k){document.querySelectorAll('[data-tab]').forEach(function(x){x.setAttribute('aria-selected',String(x.dataset.tab===k))});document.querySelectorAll('[role=tabpanel]').forEach(function(p){p.hidden=p.id!=='panel-'+k});try{sessionStorage.setItem('cadence.portal.tab',k)}catch(e){}}
function pills(root){root.querySelectorAll('.pills,.toolbar').forEach(function(g){g.querySelectorAll('.pill').forEach(function(p){p.onclick=function(){g.querySelectorAll('.pill').forEach(function(x){x.setAttribute('aria-pressed',String(x===p))});apply(g,p)}})})}
function apply(g,p){var panel=g.closest('[role=tabpanel]');if(!panel)return;var tb=panel.querySelector('tbody');if(!tb)return;
if(p.dataset.sort){var rows=[].slice.call(tb.querySelectorAll('tr'));rows.sort(function(a,b){if(p.dataset.sort==='service'){var s=a.dataset.svc.localeCompare(b.dataset.svc);if(s)return s}return b.dataset.date.localeCompare(a.dataset.date)});rows.forEach(function(r){tb.appendChild(r)});return}
var f=p.dataset.filter||'';tb.querySelectorAll('tr').forEach(function(r){if(r.classList.contains('msg-row')){r.hidden=true;return}r.hidden=!!f&&r.dataset.key!==f})}
function msgs(){document.querySelectorAll('[data-msg]').forEach(function(b){b.onclick=function(){var r=document.getElementById('msg-'+b.dataset.msg);if(!r)return;r.hidden=!r.hidden;b.setAttribute('aria-expanded',String(!r.hidden));b.textContent=r.hidden?'View':'Hide'}})}
function init(){tabs();pills(document);msgs();var k=null;try{k=sessionStorage.getItem('cadence.portal.tab')}catch(e){}if(k&&document.getElementById('panel-'+k))show(k)}
init();
var AUTO=document.body.dataset.refresh==='1';
if(AUTO){setInterval(function(){if(document.hidden)return;fetch(location.href,{headers:{'x-portal-refresh':'1'},credentials:'same-origin'}).then(function(r){if(r.redirected||!r.ok)return null;return r.text()}).then(function(t){if(!t)return;var d=new DOMParser().parseFromString(t,'text/html');var m=d.getElementById('main'),u=d.getElementById('lastUpdated');if(!m)return;var cur=document.querySelector('[data-tab][aria-selected=true]');document.getElementById('main').replaceWith(m);if(u&&document.getElementById('lastUpdated'))document.getElementById('lastUpdated').textContent=u.textContent;init();if(cur)show(cur.dataset.tab)}).catch(function(){})},300000)}
})();`;

export function renderPortal(m: PortalModel, o: PortalRenderOptions): string {
  const kpis = m.kpis
    .map(
      (k) =>
        `<div class="kpi"><div class="kpi-num">${k.value}</div><div class="kpi-label">${esc(k.label)}</div><div class="kpi-hint">${esc(k.hint)}</div></div>`,
    )
    .join('');
  const working =
    m.workingNow
      .map(
        (w) =>
          `<div class="work-row"><div><div class="work-svc">${esc(w.service)}</div><div class="work-desc">${esc(w.task)}</div></div>${chip('In progress')}</div>`,
      )
      .join('') || '<div class="card-empty">Nothing in progress right now. New work shows here as soon as it starts.</div>';
  const details = [
    ['Business name', m.client.name],
    ['Category', m.client.type],
    ['Client since', m.client.since],
  ]
    .map(([l, v]) => `<div class="det-row"><div class="det-label">${esc(l)}</div><div class="det-value">${esc(v)}</div></div>`)
    .join('');

  const weekSub = m.week.isFallback
    ? 'Nothing finished yet this week. Here is the most recent completed work. Open the Work Log tab for the full list.'
    : 'A short view of work already completed. Open the Work Log tab for the full list.';

  const overview = `<section id="panel-overview" role="tabpanel"><div class="page-head"><h2 class="page-title">${esc(
    m.monthTitle,
  )} at a glance</h2><p class="page-sub ov-sub">Last updated ${esc(m.lastUpdated)} · This month so far</p></div>
<div class="kpis">${kpis}</div>
<div class="panels"><div class="card"><div class="card-head">What we are working on now</div><div class="card-body">${working}</div></div>
<div class="card"><div class="card-head">Details we use publicly</div><div class="card-body">${details}</div></div></div>
<div class="sec-head"><h3 class="sec-title">This week · ${esc(m.week.label)}</h3><p class="page-sub">${esc(weekSub)}</p></div>
${table(
  [
    ['Date', '16%'],
    ['Service', '20%'],
    ['What we did', '50%'],
    ['Status', '14%'],
  ],
  m.week.rows.map((d) => ({ cells: doneRow(d) })),
  'Completed work shows here as soon as it is finished.',
)}</section>`;

  const workLog = `<section id="panel-work-log" role="tabpanel" hidden><div class="page-head"><h2 class="page-title">Work Log</h2><p class="page-sub">One row for each task. Sort by date or service. Proof opens the live page.</p></div><div class="toolbar"><span>Sort by</span><button type="button" class="pill" aria-pressed="true" data-sort="date">Newest first</button><button type="button" class="pill" aria-pressed="false" data-sort="service">Service</button></div>
${table(
  [
    ['Date', '13%'],
    ['Service', '17%'],
    ['What we did', '42%'],
    ['Status', '11%'],
    ['Proof link', '17%', 'c-link'],
  ],
  m.workLog.map((d) => ({ cells: [...doneRow(d), proofCell(d)], attrs: `data-date="${esc(d.dateIso)}" data-svc="${esc(d.service)}"` })),
  'Finished work is listed here with a proof link for each task.',
)}<p class="legend">Status: Done = finished and live · In progress = we are working on it now · Planned = scheduled for the coming days</p></section>`;

  const linkPills = m.liveLinks.length
    ? `<div class="pills"><button type="button" class="pill" aria-pressed="true" data-filter="">All ${m.liveLinks.length}</button>${m.linkTypes
        .map(
          (t) =>
            `<button type="button" class="pill" aria-pressed="false" data-filter="${esc(t.service)}">${esc(t.service)} ${t.count}</button>`,
        )
        .join('')}</div>`
    : '';
  const liveLinks = `<section id="panel-live-links" role="tabpanel" hidden><div class="page-head"><h2 class="page-title">Live Links</h2><p class="page-sub">Every public page we have created for you. Click a link to open the live proof.</p></div>${linkPills}
${table(
  [
    ['Date', '13%'],
    ['Type', '16%'],
    ['Platform', '17%'],
    ['Title', '34%'],
    ['Live link', '20%', 'c-link'],
  ],
  m.liveLinks.map((l) => ({
    cells: [esc(l.date), esc(l.service), esc(l.platform), esc(l.title), link(l.url)],
    attrs: `data-key="${esc(l.service)}"`,
  })),
  'Live links appear here as soon as the first public page is up.',
)}</section>`;

  const comingUp = `<section id="panel-coming-up" role="tabpanel" hidden><div class="page-head"><h2 class="page-title">Coming Up</h2><p class="page-sub">What we plan to work on in the next one to two weeks. Dates can move slightly if a listing platform is delayed.</p></div>
${table(
  [
    ['Week', '18%'],
    ['Service', '20%'],
    ['Planned work', '46%'],
    ['Status', '16%'],
  ],
  m.comingUp.map((u) => ({ cells: [esc(u.when), esc(u.service), esc(u.task), chip(u.status)] })),
  'Nothing is scheduled for the next two weeks yet.',
)}<div class="info"><div class="info-title">How this tab stays up to date</div><div class="info-text">When a planned item is finished, it moves to the Work Log and a live link is added on the Live Links tab.</div></div></section>`;

  const repPills = m.reports.length
    ? `<div class="pills"><button type="button" class="pill" aria-pressed="true" data-filter="">All</button>${m.reportMonths
        .map((k) => `<button type="button" class="pill" aria-pressed="false" data-filter="${esc(k)}">${esc(k)}</button>`)
        .join('')}</div>`
    : '';
  const repCols: Col[] = [
    ['Date', '14%'],
    ['Report', '40%'],
    ['Status', '14%'],
    ['', '32%'],
  ];
  const repRows = m.reports.flatMap((r) => {
    const title = `${esc(r.title)}${r.sub ? `<span class="rep-msg">${esc(r.sub)}</span>` : ''}`;
    const row = { cells: [esc(r.date), title, chip(r.status), reportActions(r, o)], attrs: `data-key="${esc(r.monthKey)}"` };
    if (r.kind !== 'message' || !r.body) return [row];
    return [
      row,
      {
        cells: [{ html: `<div class="msg-body">${esc(r.body)}</div>`, attrs: 'colspan="4"' }],
        attrs: `class="msg-row" id="msg-${esc(r.id)}" hidden data-key="${esc(r.monthKey)}"`,
      },
    ];
  });
  const reports = `<section id="panel-reports" role="tabpanel" hidden><div class="page-head"><h2 class="page-title">Reports</h2><p class="page-sub">Weekly updates and monthly reports in one place, so you do not need to search old messages.</p></div>${repPills}
${table(repCols, repRows, 'Your first report will appear here when it is sent.')}<div class="info"><div class="info-title">What you will see here</div><div class="info-text">Your Pixelizt contact adds each weekly update and monthly report here when it is sent. Use View PDF to open a report, or Download to save it.</div></div></section>`;

  const signOut = o.signOutAction
    ? `<form method="post" action="${esc(o.signOutAction)}" style="display:inline"><button type="submit" class="linkbtn">Sign out</button></form>`
    : '<button type="button" class="linkbtn" disabled title="Preview only">Sign out</button>';
  const tabs = [
    ['overview', 'Overview'],
    ['work-log', 'Work Log'],
    ['live-links', 'Live Links'],
    ['coming-up', 'Coming Up'],
    ['reports', 'Reports'],
  ]
    .map(
      ([k, l], i) =>
        `<button type="button" class="tab" role="tab" data-tab="${k}" aria-selected="${i === 0}" aria-controls="panel-${k}">${l}</button>`,
    )
    .join('');

  const body = `${header(m.client.name, m.lastUpdated)}
<main id="main">${overview}${workLog}${liveLinks}${comingUp}${reports}<p class="acct-m">Signed in as ${esc(o.signedInAs)}</p></main>
<nav class="tabbar" id="tabbar" aria-label="Portal sections"><div class="tabs" role="tablist">${tabs}</div><div class="tabbar-note">Signed in as ${esc(
    o.signedInAs,
  )} · ${signOut}</div></nav>
<script>${PORTAL_SCRIPT}</script>`;
  return doc(`${m.client.name} - Your work tracker`, body, ` data-refresh="${o.autoRefresh ? '1' : '0'}"`);
}

export interface GateOptions {
  /** Preview shows the code step with a fixed address and posts nowhere. */
  preview: { email: string } | null;
  /** Header name: the client's name in a preview, otherwise the portal's. */
  name?: string;
  error?: string | null;
  /** Fills the email box (from the shared portal link). */
  email?: string;
}

const GATE_SCRIPT = `(function(){
var $=function(id){return document.getElementById(id)};var email='';
function msg(id,t,err){var m=$(id);m.textContent=t||'';m.className='msg'+(err?' err':'')}
function step(code){$('gateEmail').hidden=code;$('gateCode').hidden=!code;(code?$('inCode'):$('inEmail')).focus()}
function post(url,body){return fetch(url,{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)}).then(function(r){return r.json().catch(function(){return {ok:false,error:'Something went wrong. Try again.'}})})}
function send(){var e=$('inEmail').value.trim().toLowerCase();if(!e){$('inEmail').setAttribute('aria-invalid','true');msg('msgEmail','Enter your email address first.',true);$('inEmail').focus();return}if(!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(e)){$('inEmail').setAttribute('aria-invalid','true');msg('msgEmail','Enter a full email address, like name@company.com.',true);$('inEmail').focus();return}
$('btnEmail').disabled=true;msg('msgEmail','Sending a code...');post('/p/sign-in/code',{email:e}).then(function(r){$('btnEmail').disabled=false;if(!r.ok){msg('msgEmail',r.error,true);return}email=e;$('codeHint').textContent='We sent a 6-digit code to '+e+' if it is set up for a portal. It works for 10 minutes.';msg('msgCode','');$('inCode').value='';step(true)})}
function verify(){var c=$('inCode').value.replace(/\\D/g,'');if(c.length!==6){msg('msgCode','Enter the 6-digit code from the email.',true);return}
$('btnCode').disabled=true;msg('msgCode','Checking...');post('/p/sign-in/verify',{email:email,code:c}).then(function(r){$('btnCode').disabled=false;if(!r.ok){msg('msgCode',r.error,true);return}location.href='/p'})}
$('btnEmail').onclick=send;$('inEmail').onkeydown=function(e){if(e.key==='Enter')send()};
function checkEmail(show){var v=$('inEmail').value.trim(),ok=/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(v);$('inEmail').setAttribute('aria-invalid',show&&v&&!ok?'true':'false');if(show&&v&&!ok)msg('msgEmail','Enter a full email address, like name@company.com.',true);else if(ok||!v)msg('msgEmail','');return ok}
$('inEmail').oninput=function(){checkEmail(false)};$('inEmail').onblur=function(){checkEmail(true)};
$('inCode').oninput=function(){var d=this.value.replace(/\\D/g,'').slice(0,6);if(this.value!==d)this.value=d};$('btnCode').onclick=verify;$('inCode').onkeydown=function(e){if(e.key==='Enter')verify()};
$('btnOther').onclick=function(){step(false)};$('btnResend').onclick=function(){$('inEmail').value=email;step(false);send()};
})();`;

export function renderGate(o: GateOptions): string {
  const preview = o.preview;
  const emailStep = `<div id="gateEmail"${preview ? ' hidden' : ''}><h2>Sign in to your work tracker</h2><p>Enter the email your Pixelizt contact set up for you. We will send you a 6-digit code.</p><label for="inEmail">Email</label><input id="inEmail" type="email" autocomplete="email" inputmode="email" maxlength="254" required aria-describedby="msgEmail"${o.email ? ` value="${esc(o.email)}"` : ''}><p class="msg${
    o.error ? ' err' : ''
  }" id="msgEmail" role="status">${esc(o.error ?? '')}</p><button type="button" class="btn btn-primary" id="btnEmail">Send code</button></div>`;
  const codeStep = `<div id="gateCode"${preview ? '' : ' hidden'}><h2>Check your email</h2><p id="codeHint">${
    preview
      ? preview.email
        ? `We sent a 6-digit code to ${esc(preview.email)}. It works for 10 minutes.`
        : 'This client has no portal email yet. Add one in Manage so they can sign in.'
      : ''
  }</p><label for="inCode">6-digit code</label><input id="inCode" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="14"${
    preview ? ' value="" placeholder="000000" disabled' : ''
  }><p class="msg" id="msgCode" role="status"></p><button type="button" class="btn btn-primary" id="btnCode"${
    preview ? ' disabled' : ''
  }>Sign in</button><div class="row"><button type="button" class="linkbtn" id="btnOther"${preview ? ' disabled' : ''}>Use another email</button><button type="button" class="linkbtn" id="btnResend"${
    preview ? ' disabled' : ''
  }>Send a new code</button></div></div>`;
  const body = `${header(o.name ?? 'Pixelizt client portal', null)}<main id="main"><section class="gate" id="gate">${emailStep}${codeStep}<p class="fine">You stay signed in on this device for 30 days.${
    preview ? ' <span class="pv-note">Preview of the sign-in screen. Nothing is sent.</span>' : ''
  }</p></section></main>${preview ? '' : `<script>${GATE_SCRIPT}</script>`}`;
  return doc('Sign in · Pixelizt client portal', body);
}

/** Simple page for a portal problem (for example an expired report link). */
export function renderNotice(title: string, text: string): string {
  return doc(
    title,
    `${header('Pixelizt client portal', null)}<main id="main"><div class="neutral"><h2>${esc(title)}</h2><p>${esc(text)}</p><p><a class="btn btn-ghost" href="/p">Back to your portal</a></p></div></main>`,
  );
}
