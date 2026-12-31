import './shared/fonts';
import './shared/styles.css';
import './app.css';
import { sb, whoami, errText, type Whoami, can, owners, type OwnerKey } from './shared/supabase';
import { suppliersBasicView } from './shared/suppliers';
import { requireSession, signOut, notice, ensureMfa } from './shared/auth';
import { h, mount, toast, fmtDate } from './shared/ui';
import { t, lang } from './shared/i18n';
import { shell, card, field, sheet } from './shared/shell';
import { navGroups } from './shared/nav';
import { tx, type TKey } from './text';
import { loadMine, reqView, reqPill, receiveSheet, type Order as GOrder, type OLine as GLine, type Mine, type Req, type Line, type Approval, type Cat } from './pr';

type Supplier = { id: string; code: string; name: string; name_th: string | null; status: string; review_state: string; payment_terms: string | null };
type Order = { id: string; ref: string | null; supplier_id: string; supplier_code: string; supplier_name: string; supplier_name_th: string | null; supplier_address: string | null;
  supplier_reg_no: string | null; supplier_email: string | null; supplier_phone: string | null; supplier_review: string; supplier_status: string; site_id: string | null; site_code: string | null;
  site_name: string | null; site_address: string | null; deliver_to: string | null; deliver_by: string | null; payment_terms: string | null; note: string | null; vat_pct: number;
  single_source: string | null; review_note: string | null; status: string; issued_by_name: string | null; issued_at: string | null; created_by_name: string | null; created_at: string;
  subtotal: number; quotes_n: number };
type OLine = { id: string; order_id: string; req_line_id: string | null; line_no: number; description: string; qty: number; unit: string; unit_price: number; received_qty: number;
  req_ref: string | null; requester_name: string | null };
type Quote = { id: string; order_id: string; supplier_name: string; amount: number | null; file_path: string | null; chosen: boolean; note: string | null };
type Receipt = { id: string; ref: string; order_id: string; received_by_name: string; received_on: string; note: string | null; lines: { description: string; qty: number; unit: string }[] };
type Intake = { id: string; team: string; description: string; qty: number; site_name: string | null; holder_name: string | null; order_ref: string | null; supplier_name: string | null; status: string; created_at: string };
type Site = { id: string; code: string; name: string };
type Person = { id: string; full_name: string; employee_no: string | null; position: string | null };
type Step = { above: number; label: string; label_th?: string | null; approver_id?: string | null; backup_id?: string | null };
type Settings = { ladder: Step[]; it_mgr_id: string | null; it_mgr_backup_id: string | null; acct_id: string | null; acct_backup_id: string | null; md_id: string | null; md_backup_id: string | null; md_above: number; sup_self?: boolean; acct_self?: boolean;
  quotes_above: number; quotes_min: number; single_source: boolean; review_rule: string; it_check: boolean; ga_check: boolean; vat_pct: number;
  po_terms: string; po_terms_th: string; categories: Cat[] };
type Checks = { subtotal: number; quotes: number; review: string; blocks: string[]; warnings: string[] };

const TABS = ['dashboard', 'work', 'requisitions', 'approvals', 'toorder', 'orders', 'suppliers', 'receive', 'intake', 'settings'] as const;
type Tab = typeof TABS[number];

const root = document.getElementById('app')!;
let me: Whoami;
let role = '';
/** The page in the address: Self/Team in the menu opens the overview, shown as #team (old #dashboard links still work). */
const hashKey = () => { const k = location.hash.slice(1); return k === 'team' ? 'dashboard' : k; };
let tab: Tab = (TABS as readonly string[]).includes(hashKey()) ? hashKey() as Tab : 'dashboard';
let mine: Mine | null = null;
let reqs: Req[] = [], lines: Line[] = [], aps: Approval[] = [], orders: Order[] = [], olines: OLine[] = [], quotes: Quote[] = [], receipts: Receipt[] = [], intake: Intake[] = [];
let sups: Supplier[] = [], sites: Site[] = [], people: Person[] = [];
let cfg: Settings | null = null;
/** open orders with lines this person can record as received (Accounting, IT for IT items, GA for building items and supplies) */
type Recv = GOrder & { site_name: string | null; lines: (GLine & { category: string; is_asset: boolean })[] };
let toRecv: Recv[] = [];
let openReq: Req | null = null, openOrder: Order | null = null;
let fOrd = 'open', fReq = 'pending';
/** Purchase orders and Requisitions: rows or status cards, kept per browser. */
let oView = localStorage.getItem('pc.view.orders') === 'cards' ? 'cards' : 'list';
let rView = localStorage.getItem('pc.view.reqs') === 'cards' ? 'cards' : 'list';

// what the person may do here (Admin > Users Management > Roles & rights)
const may = (r: string) => can(me, 'procurement', r);
const back = () => may('order.edit');
const anyRole = () => Boolean(role);
const isAdmin = () => may('settings');
const isTeam = () => Boolean(me.access.admin || me.access.it || me.access.facility);
const myId = () => me.employee!.id;
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);
const d = (iso: string | null | undefined) => (iso ? fmtDate(iso.slice(0, 10), lang) : '');
const num = (v: number) => Number(v).toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const kpi = (v: string | number, l: string, tone = '', go?: () => void) =>
  h(go ? 'button' : 'div', { class: `kpi ${tone}`, onclick: go }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
const oPill = (s: string) => h('span', { class: `pill ${s === 'received' ? 'grn' : s === 'issued' || s === 'partly_received' ? 'amb' : s === 'cancelled' ? 'red' : ''}` }, tx(('os_' + s) as TKey));
const sName = (s: { name: string; name_th: string | null }) => (lang === 'th' && s.name_th ? s.name_th : s.name);
const goTab = (k: Tab) => { tab = k; openReq = null; openOrder = null; history.replaceState(null, '', '#' + k); window.scrollTo(0, 0); render(); };
const toOrder = () => lines.filter((l) => reqs.find((r) => r.id === l.req_id)?.status === 'approved' && (!l.order_id || l.order_status === 'cancelled'));
/** steps decided by role here (IT/GA check, steps with no approver set); named approvers decide in Workplace > Team */
const toApprove = () => (mine?.checks ?? []);
const checkRight = () => may('approve.unassigned') || can(me, 'it', 'purchase.check') || can(me, 'facility', 'purchase.check');
const waitIntake = () => intake.filter((i) => i.status === 'waiting');
const recvLines = () => toRecv.reduce((n, o) => n + o.lines.length, 0);
const canRecv = () => can(me, 'it', 'intake.register') || can(me, 'facility', 'intake.register') || [cfg?.acct_id, cfg?.acct_backup_id].includes(myId());
const workCount = () => toApprove().length + (back() ? toOrder().length : 0) + waitIntake().length + recvLines();

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) { toast(errText(error), 'err'); throw error; }
  return data as T;
}

async function start() {
  await requireSession(root);
  try { me = await whoami(); } catch (e) { notice(root, tx('title'), errText(e)); return; }
  if (!me.employee) { notice(root, tx('title'), t('notLinked'), h('button', { class: 'go', onclick: signOut }, t('signOut'))); return; }
  role = ((await sb.rpc('pc_my_role')).data as string | null) ?? '';
  try { await loadAll(); } catch (e) { notice(root, tx('title'), errText(e), h('a', { class: 'go', href: '../' }, '← ' + t('appName'))); return; }
  // Search opens a request or order with #open=r:<id> / #open=o:<id>
  const om = /^#open=([ro]):([0-9a-f-]{36})$/.exec(location.hash);
  if (om) {
    if (om[1] === 'o') { openOrder = orders.find((o) => o.id === om[2]) ?? null; tab = 'orders'; }
    else { openReq = (anyRole() ? reqs : [...(mine?.reqs ?? []), ...(mine?.toApprove ?? [])]).find((r) => r.id === om[2]) ?? null; tab = 'requisitions'; }
    if (!allowed(tab)) { tab = 'dashboard'; openOrder = null; }
    history.replaceState(null, '', '#' + tab);
  }
  if (!allowed(tab)) tab = 'dashboard';
  render();
}

function allowed(k: Tab) {
  if (['work', 'dashboard'].includes(k)) return true;
  if (k === 'approvals') return checkRight() || toApprove().length > 0;
  if (k === 'intake') return isTeam() || anyRole();
  if (k === 'receive') return canRecv() || toRecv.length > 0;
  if (k === 'settings') return isAdmin();
  // suppliers are kept here only while the Suppliers app is off
  if (k === 'suppliers') return own.suppliers === 'procurement' && (may('suppliers.edit') || anyRole());
  if (k === 'toorder') return back();
  return anyRole();
}

let own = {} as Record<OwnerKey, string>;

async function loadAll() {
  own = await owners();
  mine = await loadMine(myId());
  const sx = await sb.rpc('pc_settings');
  cfg = sx.data as Settings;
  if (anyRole()) {
    const [rq, ln, ap, od, ol, qt, rc, su, st, pp] = await Promise.all([
      sb.from('pc_requisitions').select('*').order('created_at', { ascending: false }).limit(3000),
      sb.from('pc_req_lines').select('*').order('line_no').limit(20000),
      sb.from('pc_approvals').select('*').order('step').limit(20000),
      sb.from('pc_orders').select('*').order('created_at', { ascending: false }).limit(3000),
      sb.from('pc_order_lines').select('*').order('line_no').limit(20000),
      sb.from('pc_quotes').select('*').limit(10000),
      sb.from('pc_receipts').select('*').order('received_on', { ascending: false }).limit(10000),
      sb.from('srm_suppliers').select('id, code, name, name_th, status, review_state, payment_terms').order('name'),
      sb.from('sites').select('id, code, name').eq('active', true).order('code'),
      sb.rpc('pc_people'),
    ]);
    for (const x of [rq, ln, ap, od, ol]) if (x.error) throw x.error;
    reqs = rq.data as Req[]; lines = ln.data as Line[]; aps = ap.data as Approval[]; orders = od.data as Order[]; olines = ol.data as OLine[];
    quotes = (qt.data ?? []) as Quote[]; receipts = (rc.data ?? []) as Receipt[]; sups = (su.data ?? []) as Supplier[]; sites = (st.data ?? []) as Site[]; people = (pp.data ?? []) as Person[];
  }
  toRecv = ((await sb.rpc('pc_to_receive')).data ?? []) as Recv[];
  const it = await sb.from('pc_asset_intake').select('*').order('created_at', { ascending: false }).limit(2000);
  intake = (it.data ?? []) as Intake[];
  if (openOrder) openOrder = orders.find((o) => o.id === openOrder!.id) ?? null;
  if (openReq) openReq = (anyRole() ? reqs : [...(mine?.reqs ?? []), ...(mine?.toApprove ?? [])]).find((r) => r.id === openReq!.id) ?? null;
}
async function refresh() { await loadAll(); render(); }

function render() {
  const tabs = TABS.filter((k) => !['dashboard', 'work'].includes(k) && allowed(k));
  const view = shell({
    root, active: tab === 'dashboard' ? 'dash' : tab === 'work' ? 'work' : 'pc', brand: tx('title'),
    groups: navGroups(me, '../', { dash: { href: undefined, onclick: () => goTab('dashboard') }, work: { href: undefined, onclick: () => goTab('work'), count: workCount() || undefined } }),
    title: openOrder ? `${openOrder.ref ?? tx('os_draft')} · ${openOrder.supplier_name}` : openReq ? openReq.ref : tx(tab), crumb: tx('title'), user: me.employee?.email ?? '', onLang: render, tab,
    tabs: tabs.map((k) => ({ key: k, label: tx(k), onclick: () => goTab(k), count: k === 'approvals' ? toApprove().length || undefined : k === 'toorder' ? toOrder().length || undefined : k === 'intake' ? waitIntake().length || undefined : k === 'receive' ? recvLines() || undefined : undefined })),
  });
  const body = openOrder ? orderView(openOrder) : openReq ? reqDetail(openReq)
    : tab === 'dashboard' ? dashboardView() : tab === 'work' ? workView() : tab === 'approvals' ? approvalsView()
    : tab === 'toorder' ? toOrderView() : tab === 'orders' ? ordersView() : tab === 'requisitions' ? reqsView() : tab === 'receive' ? receiveView() : tab === 'intake' ? intakeView() : tab === 'suppliers' ? [suppliersBasicView({ owners: own, app: 'procurement', canEdit: may('suppliers.edit'), root })] : settingsView();
  mount(view, body);
}

// ---------- self ----------
function reqDetail(r: Req) {
  const m: Mine = anyRole() ? { reqs, lines, approvals: aps, toApprove: mine?.toApprove ?? [], checks: toApprove(), ready: mine?.ready ?? [], cats: cfg?.categories ?? [] } : mine!;
  const withLines = { ...m, lines: m.lines.length ? m.lines : lines, approvals: m.approvals.length ? m.approvals : aps };
  return reqView(r, withLines, { back: () => { openReq = null; render(); }, again: () => void refresh(), myId: myId(), ensureMfa: () => ensureMfa(root, () => render()) });
}
function approvalsView() {
  const rows = toApprove();
  return [h('div', { class: 'mut sm' }, tx('apprHelp')), card(`${tx('approvals')} (${rows.length})`, rows.length ? h('ul', { class: 'list' }, rows.map((r) => h('li', { class: 'r', onclick: () => { openReq = r; render(); } },
    h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, r.ref), ' ', r.employee_name), h('div', { class: 'xs mut' }, [num(r.total), r.reason.slice(0, 80)].join(' · '))),
    reqPill(r.status)))) : h('div', { class: 'empty' }, tx('none')), { flush: true })];
}

// ---------- dashboard and work ----------
function dashboardView() {
  const open = orders.filter((o) => ['issued', 'partly_received'].includes(o.status));
  return [
    h('div', { class: 'kpis' },
      kpi((mine?.reqs ?? []).filter((r) => !['received', 'rejected', 'cancelled'].includes(r.status)).length, tx('kMine'), '', () => { location.href = '../selfservice/#purchase'; }),
      (mine?.toApprove.length ?? 0) ? kpi(mine!.toApprove.length, tx('kTeamAppr'), 'amb', () => { location.href = '../#team'; }) : null,
      allowed('approvals') ? kpi(toApprove().length, tx('approvals'), toApprove().length ? 'amb' : '', () => goTab('approvals')) : null,
      anyRole() ? kpi(reqs.filter((r) => r.status === 'pending').length, tx('kWaitAppr'), '', () => { fReq = 'pending'; goTab('requisitions'); }) : null,
      back() ? kpi(toOrder().length, tx('kToOrder'), toOrder().length ? 'amb' : '', () => goTab('toorder')) : null,
      anyRole() ? kpi(orders.filter((o) => o.status === 'draft').length, tx('kDraft'), '', () => { fOrd = 'draft'; goTab('orders'); }) : null,
      anyRole() ? kpi(open.length, tx('kOpenPo'), '', () => { fOrd = 'open'; goTab('orders'); }) : null,
      waitIntake().length || isTeam() ? kpi(waitIntake().length, tx('kIntake'), waitIntake().length ? 'amb' : '', () => goTab('intake')) : null),
    !anyRole() ? h('div', { class: 'mut sm' }, tx('noAccess')) : null,
  ];
}
function workView() {
  return [
    toApprove().length ? card(`${tx('approvals')} (${toApprove().length})`, h('div', { class: 'row pad0' }, h('button', { class: 'btn', onclick: () => goTab('approvals') }, tx('approvals')))) : null,
    back() && toOrder().length ? card(`${tx('kToOrder')} (${toOrder().length})`, h('div', { class: 'row pad0' }, h('button', { class: 'btn', onclick: () => goTab('toorder') }, tx('toorder')))) : null,
    recvLines() ? card(`${tx('kToReceive')} (${recvLines()})`, h('div', { class: 'row pad0' }, h('button', { class: 'btn', onclick: () => goTab('receive') }, tx('receive')))) : null,
    waitIntake().length ? card(`${tx('kIntake')} (${waitIntake().length})`, h('div', { class: 'row pad0' }, h('button', { class: 'btn', onclick: () => goTab('intake') }, tx('intake')))) : null,
  ].filter(Boolean) as Node[];
}

// ---------- goods received ----------
function receiveView() {
  return [h('div', { class: 'mut sm' }, tx('receiveHelp')),
    ...toRecv.map((o) => card(`${o.ref ?? ''} · ${o.supplier_name ?? ''}`, [
      h('ul', { class: 'list' }, o.lines.map((l) => h('li', null, h('div', { class: 'grow' }, h('div', null, l.description),
        h('div', { class: 'xs mut' }, [`${num(l.received_qty)} / ${num(l.qty)} ${l.unit}`, l.req_ref, l.requester_name, l.is_asset ? tx('toRegister') : l.category === 'stock' ? tx('toStock') : null].filter(Boolean).join(' · ')))))),
      h('div', { class: 'row' }, h('button', { class: 'btn p', onclick: () => receiveSheet(o, o.lines.map((l) => ({ ...l, qty: Number(l.qty), received_qty: Number(l.received_qty) })), () => void refresh(), () => ensureMfa(root, () => render())) }, tx('recordGr'))),
    ] as Node[], { flush: true })),
    toRecv.length ? null : h('div', { class: 'empty' }, tx('none'))].filter(Boolean) as Node[];
}

// ---------- list or cards ----------
/** List | Cards above Purchase orders and Requisitions; the choice is kept per browser. */
function viewStrip(which: 'orders' | 'reqs') {
  const cur = which === 'orders' ? oView : rView;
  const set = (v: string) => { if (which === 'orders') oView = v; else rView = v; localStorage.setItem(`pc.view.${which}`, v); render(); };
  return h('div', { class: 'ptabs' }, (['list', 'cards'] as const).map((k) => h('button', { class: cur === k ? 'on' : '', onclick: () => set(k) }, tx(k === 'list' ? 'vList' : 'vCards'))));
}
type BCard = { ref: string; title: string; line: string; foot: string; open: () => void };
const MAXC = 60;
/** Status columns of cards, like the Leads pipeline in Business Development. */
function board(cols: { title: string; sub: string; cards: BCard[] }[]) {
  return h('div', { class: 'board' }, cols.map((c) => h('div', { class: 'col' },
    h('div', { class: 'colhd' }, h('b', null, c.title), h('span', { class: 'xs mut' }, c.sub)),
    c.cards.slice(0, MAXC).map((x) => h('button', { class: 'lcard', onclick: x.open },
      h('div', { class: 'xs mut' }, x.ref), h('div', { class: 'b' }, x.title), x.line ? h('div', { class: 'sm' }, x.line) : null, h('div', { class: 'xs mut' }, x.foot))),
    c.cards.length > MAXC ? h('div', { class: 'xs mut' }, tx('moreInList').replace('{n}', String(c.cards.length - MAXC))) : null)));
}

// ---------- requisitions (back office) ----------
function reqsView() {
  const sel = h('select', null, ['pending', 'approved', 'ordered', 'received', 'rejected', 'cancelled', ''].map((s) => opt(s, s ? reqPill(s).textContent ?? s : tx('all'), s === fReq))) as HTMLSelectElement;
  sel.addEventListener('change', () => { fReq = sel.value; render(); });
  if (rView === 'cards') {
    const cols: [string, string[]][] = [['pending', ['pending']], ['approved', ['approved']], ['ordered', ['ordered']], ['received', ['received']], ['closed', ['rejected', 'cancelled']]];
    return [viewStrip('reqs'), board(cols.map(([k, ss]) => {
      const col = reqs.filter((r) => ss.includes(r.status));
      return { title: k === 'closed' ? tx('colClosed') : reqPill(k).textContent ?? k, sub: `${col.length} · ฿${num(col.reduce((n, r) => n + Number(r.total), 0))}`,
        cards: col.map((r) => ({ ref: r.ref, title: r.employee_name, line: r.reason.slice(0, 60),
          foot: [num(r.total), r.status === 'pending' && r.waiting_on ? r.waiting_on : d(r.created_at), ss.length > 1 ? reqPill(r.status).textContent : null].filter(Boolean).join(' · '), open: () => { openReq = r; window.scrollTo(0, 0); render(); } })) };
    }))];
  }
  const rows = reqs.filter((r) => !fReq || r.status === fReq);
  return [viewStrip('reqs'), h('div', { class: 'filters' }, sel),
    card(`${tx('requisitions')} (${rows.length})`, rows.length ? h('ul', { class: 'list' }, rows.map((r) => h('li', { class: 'r', onclick: () => { openReq = r; render(); } },
      h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, r.ref), ' ', r.employee_name, r.unit_name ? h('span', { class: 'mut' }, ` · ${r.unit_name}`) : null),
        h('div', { class: 'xs mut' }, [num(r.total), d(r.created_at), r.status === 'pending' && r.waiting_on ? r.waiting_on : null, r.reason.slice(0, 60)].filter(Boolean).join(' · '))),
      reqPill(r.status)))) : h('div', { class: 'empty' }, tx('none')), { flush: true })];
}

// ---------- to order ----------
function toOrderView() {
  const ls = toOrder();
  const picks = new Set<string>();
  const byReq = new Map<string, Line[]>();
  ls.forEach((l) => byReq.set(l.req_id, [...(byReq.get(l.req_id) ?? []), l]));
  return [
    h('div', { class: 'mut sm' }, tx('toOrderHelp')),
    h('div', { class: 'row pad0' }, h('button', { class: 'btn p', disabled: !ls.length || undefined, onclick: () => makeOrder([...picks]) }, tx('makeOrder'))),
    ...[...byReq].map(([rid, rl]) => {
      const r = reqs.find((x) => x.id === rid)!;
      return card(`${r.ref} · ${r.employee_name}`, h('ul', { class: 'list' }, rl.map((l) => {
        const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
        cb.addEventListener('change', () => { if (cb.checked) picks.add(l.id); else picks.delete(l.id); });
        return h('li', null, h('label', { class: 'chk grow' }, cb, ' ', h('span', null, l.description, h('div', { class: 'xs mut' },
          [`${l.qty} ${l.unit} × ${num(l.est_price)}`, l.stock_code, r.site_name, r.needed_by ? `${t('wBy')} ${d(r.needed_by)}` : null, r.supplier_hint].filter(Boolean).join(' · ')))));
      })), { flush: true });
    }),
    ls.length ? null : h('div', { class: 'empty' }, tx('none')),
  ].filter(Boolean) as Node[];
}

function makeOrder(ids: string[]) {
  if (!ids.length) { toast(tx('pickLines'), 'err'); return; }
  const usable = sups.filter((s) => s.status !== 'blocked');
  if (!usable.length) { toast(tx('noSuppliers'), 'err'); return; }
  const first = lines.find((l) => l.id === ids[0])!; const r0 = reqs.find((r) => r.id === first.req_id)!;
  const need = ids.map((i) => reqs.find((r) => r.id === lines.find((l) => l.id === i)?.req_id)?.needed_by).filter(Boolean).sort()[0] ?? '';
  const sup = h('select', { required: true }, opt('', tx('pickSupplier')), usable.map((s) => opt(s.id, `${s.code} · ${sName(s)}${s.review_state !== 'not_needed' ? ` (${tx('reviewState')}: ${tx(('rv_' + s.review_state) as TKey)})` : ''}`))) as HTMLSelectElement;
  const site = h('select', null, opt('', '—'), sites.map((s) => opt(s.id, `${s.code} · ${s.name}`, s.id === r0.site_id))) as HTMLSelectElement;
  const by = h('input', { type: 'date', value: need }) as HTMLInputElement;
  const to = h('input') as HTMLInputElement, note = h('textarea', { rows: 2 }) as HTMLTextAreaElement;
  const { close } = sheet(tx('makeOrder'), [field(tx('supplier'), sup, { full: true }), h('div', { class: 'fg' }, field(tx('deliverSite'), site), field(tx('deliverBy'), by), field(tx('deliverTo'), to, { full: true }),
    field(tx('note'), note, { full: true }))], [h('button', { type: 'submit', class: 'btn p' }, tx('makeOrder'))], async () => {
    if (!(await ensureMfa(root, () => render()))) return;
    try {
      const o = await rpc<{ id: string }>('pc_order_create', { p: { supplier_id: sup.value, line_ids: ids, site_id: site.value || null, deliver_by: by.value || null, deliver_to: to.value, note: note.value } });
      close(); await loadAll(); openOrder = orders.find((x) => x.id === o.id) ?? null; tab = 'orders'; render();
    } catch { /* shown */ }
  });
}

// ---------- orders ----------
function ordersView() {
  const sel = h('select', null, [['open', tx('kOpenPo')], ['draft', tx('os_draft')], ['received', tx('os_received')], ['cancelled', tx('os_cancelled')], ['', tx('all')]].map(([v, l]) => opt(v, l, v === fOrd))) as HTMLSelectElement;
  sel.addEventListener('change', () => { fOrd = sel.value; render(); });
  if (oView === 'cards') {
    return [viewStrip('orders'), board(['draft', 'issued', 'partly_received', 'received', 'cancelled'].map((k) => {
      const col = orders.filter((o) => o.status === k);
      return { title: tx(('os_' + k) as TKey), sub: `${col.length} · ฿${num(col.reduce((n, o) => n + Number(o.subtotal), 0))}`,
        cards: col.map((o) => ({ ref: o.ref ?? tx('os_draft'), title: o.supplier_name, line: o.site_name ?? '',
          foot: [num(o.subtotal), o.deliver_by ? `${t('wBy')} ${d(o.deliver_by)}` : d(o.issued_at ?? o.created_at)].filter(Boolean).join(' · '), open: () => { openOrder = o; window.scrollTo(0, 0); render(); } })) };
    }))];
  }
  const rows = orders.filter((o) => !fOrd || (fOrd === 'open' ? ['issued', 'partly_received'].includes(o.status) : o.status === fOrd));
  return [viewStrip('orders'), h('div', { class: 'filters' }, sel),
    card(`${tx('orders')} (${rows.length})`, rows.length ? h('ul', { class: 'list' }, rows.map((o) => h('li', { class: 'r', onclick: () => { openOrder = o; window.scrollTo(0, 0); render(); } },
      h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, o.ref ?? tx('os_draft')), ' ', o.supplier_name),
        h('div', { class: 'xs mut' }, [num(o.subtotal), o.site_name, o.deliver_by ? `${t('wBy')} ${d(o.deliver_by)}` : null, d(o.issued_at ?? o.created_at)].filter(Boolean).join(' · '))),
      oPill(o.status)))) : h('div', { class: 'empty' }, tx('none')), { flush: true })];
}

function orderView(o: Order) {
  const ls = olines.filter((l) => l.order_id === o.id), qs = quotes.filter((q) => q.order_id === o.id), rs = receipts.filter((r) => r.order_id === o.id);
  const draft = o.status === 'draft' && back();
  const vat = Number(o.vat_pct) || 0, sub = ls.reduce((n, l) => n + Number(l.qty) * Number(l.unit_price), 0);
  const checks = h('div', null);
  if (o.status === 'draft') void sb.rpc('pc_order_checks', { p_order: o.id }).then(({ data }) => {
    const c = data as Checks | null; if (!c) return;
    checks.replaceWith(card(tx('checks'), [
      c.blocks.length ? h('div', { class: 'banner bad' }, h('b', null, tx('blocks')), h('ul', null, c.blocks.map((b) => h('li', null, b)))) : null,
      c.warnings.length ? h('div', { class: 'banner warn' }, h('b', null, tx('warnings')), h('ul', null, c.warnings.map((b) => h('li', null, b)))) : null,
      !c.blocks.length && !c.warnings.length ? h('div', { class: 'banner info' }, tx('allClear')) : null] as Node[]));
  });
  // editable fields on a draft
  const site = h('select', { disabled: !draft || undefined }, opt('', '—'), sites.map((s) => opt(s.id, `${s.code} · ${s.name}`, s.id === o.site_id))) as HTMLSelectElement;
  const by = h('input', { type: 'date', value: o.deliver_by ?? '', disabled: !draft || undefined }) as HTMLInputElement;
  const to = h('input', { value: o.deliver_to ?? '', disabled: !draft || undefined }) as HTMLInputElement;
  const terms = h('input', { value: o.payment_terms ?? '', disabled: !draft || undefined }) as HTMLInputElement;
  const vatI = h('input', { type: 'number', min: '0', max: '30', step: '0.01', value: String(vat), disabled: !draft || undefined }) as HTMLInputElement;
  const note = h('textarea', { rows: 2, disabled: !draft || undefined }, o.note ?? '') as HTMLTextAreaElement;
  const single = h('textarea', { rows: 2, disabled: !draft || undefined }, o.single_source ?? '') as HTMLTextAreaElement;
  const edits = new Map<string, { desc: HTMLInputElement; qty: HTMLInputElement; price: HTMLInputElement }>();
  const save = async () => {
    await rpc('pc_order_save', { p: { id: o.id, site_id: site.value || null, deliver_by: by.value || null, deliver_to: to.value, payment_terms: terms.value, note: note.value, vat_pct: vatI.value,
      single_source: single.value, lines: [...edits].map(([id, e]) => ({ id, description: e.desc.value, qty: e.qty.value, unit_price: e.price.value })) } });
  };
  const lineRows = ls.map((l) => {
    if (draft) {
      const e = { desc: h('input', { value: l.description }) as HTMLInputElement, qty: h('input', { class: 'num', type: 'number', min: '0.01', step: '0.01', value: String(l.qty) }) as HTMLInputElement,
        price: h('input', { class: 'num', type: 'number', min: '0', step: '0.01', value: String(l.unit_price) }) as HTMLInputElement };
      edits.set(l.id, e);
      return h('tr', null, h('td', null, l.line_no), h('td', null, e.desc, h('div', { class: 'xs mut' }, [l.req_ref, l.requester_name].filter(Boolean).join(' · '))), h('td', null, e.qty), h('td', null, l.unit), h('td', null, e.price),
        h('td', { class: 'num' }, num(Number(l.qty) * Number(l.unit_price))),
        h('td', null, h('button', { class: 'btn sm ghost', title: tx('removeLine'), onclick: async () => { try { await rpc('pc_order_line_remove', { p_line: l.id }); await refresh(); } catch { /* shown */ } } }, '×')));
    }
    return h('tr', null, h('td', null, l.line_no), h('td', null, l.description, h('div', { class: 'xs mut' }, [l.req_ref, l.requester_name, o.status !== 'draft' ? `${l.received_qty}/${l.qty}` : null].filter(Boolean).join(' · '))),
      h('td', null, l.qty), h('td', null, l.unit), h('td', null, num(l.unit_price)), h('td', { class: 'num' }, num(Number(l.qty) * Number(l.unit_price))), h('td', null));
  });
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { openOrder = null; render(); } }, '← ' + tx('orders')),
      o.status !== 'draft' ? h('button', { class: 'btn', onclick: () => void printOrder(o, ls) }, tx('print')) : null,
      draft ? h('button', { class: 'btn', onclick: async () => { try { await save(); toast(tx('saved')); await refresh(); } catch { /* shown */ } } }, tx('save')) : null,
      draft && may('order.issue') ? h('button', { class: 'btn p', onclick: async () => {
        if (!confirm(tx('issueQ'))) return; if (!(await ensureMfa(root, () => render()))) return;
        try { await save(); await rpc('pc_order_issue', { p_order: o.id }); toast(tx('issued')); await refresh(); } catch { await refresh(); } } }, tx('issue')) : null,
      draft && may('order.cancel') ? h('button', { class: 'btn ghost d', onclick: async () => { if (!confirm(tx('deleteDraftQ'))) return; try { await rpc('pc_order_cancel', { p_order: o.id, p_note: null }); openOrder = null; await refresh(); } catch { /* shown */ } } }, tx('deleteDraft')) : null,
      may('order.cancel') && ['issued', 'partly_received'].includes(o.status) && !rs.length ? h('button', { class: 'btn ghost d', onclick: () => cancelOrder(o) }, tx('cancelOrder')) : null),
    h('div', { class: 'row pad0' }, oPill(o.status), o.supplier_review !== 'not_needed' ? h('span', { class: `pill ${o.supplier_review === 'ok' ? 'grn' : o.supplier_review === 'pending' ? 'amb' : 'red'}` },
      `${tx('reviewState')}: ${tx(('rv_' + o.supplier_review) as TKey)}`) : null, o.review_note ? h('span', { class: 'mut sm' }, o.review_note) : null),
    o.status === 'draft' ? checks : null,
    card(o.supplier_name, h('div', { class: 'fg' }, field(tx('deliverSite'), site), field(tx('deliverBy'), by), field(tx('deliverTo'), to, { full: true }), field(tx('paymentTerms'), terms),
      field(tx('vat'), vatI), field(tx('note'), note, { full: true }))),
    card(tx('lines'), h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, tx('description')), h('th', null, tx('qty')), h('th', null, tx('unit')), h('th', null, tx('unitPrice')), h('th', { class: 'num' }, tx('amount')), h('th', null))),
      h('tbody', null, lineRows),
      h('tfoot', null, h('tr', null, h('td', { colspan: 5 }, tx('subtotal')), h('td', { class: 'num' }, num(sub)), h('td', null)),
        h('tr', null, h('td', { colspan: 5 }, `${tx('vatAmt')} ${vat}%`), h('td', { class: 'num' }, num(sub * vat / 100)), h('td', null)),
        h('tr', null, h('td', { colspan: 5 }, h('b', null, tx('grand'))), h('td', { class: 'num' }, h('b', null, num(sub * (1 + vat / 100)))), h('td', null))))), { flush: true }),
    card(`${tx('quotes')} (${qs.length})`, [
      qs.length ? h('ul', { class: 'list' }, qs.map((q) => h('li', null, h('div', { class: 'grow' }, q.supplier_name, q.chosen ? h('span', { class: 'pill grn' }, tx('chosen')) : null,
        h('div', { class: 'xs mut' }, [q.amount != null ? num(q.amount) : null, q.note].filter(Boolean).join(' · '))),
        q.file_path ? h('button', { class: 'btn sm', onclick: () => void openFile(q.file_path!) }, '📎') : null,
        draft && may('quote.edit') ? h('button', { class: 'btn sm ghost', onclick: async () => { try { await rpc('pc_quote_remove', { p_id: q.id }); await refresh(); } catch { /* shown */ } } }, '×') : null))) : null,
      draft && may('quote.edit') ? h('div', { class: 'row pad0' }, h('button', { class: 'btn sm', onclick: () => addQuote(o) }, tx('addQuote'))) : null,
      draft || o.single_source ? field(tx('singleSource'), single, { full: true, help: tx('singleSourceHelp') }) : null,
    ] as Node[]),
    o.status !== 'draft' ? card(`${tx('receipts')} (${rs.length})`, rs.length ? h('ul', { class: 'list' }, rs.map((r) => h('li', null, h('div', { class: 'grow' }, h('span', { class: 'ref' }, r.ref), ' ', d(r.received_on),
      h('div', { class: 'xs mut' }, [`${tx('receivedBy')} ${r.received_by_name}`, r.lines.map((l) => `${l.description} ${l.qty} ${l.unit}`).join(', '), r.note].filter(Boolean).join(' · ')))))) : h('div', { class: 'empty' }, tx('noReceipts')), { flush: true }) : null,
  ].filter(Boolean) as Node[];
}

async function openFile(path: string) {
  const w = window.open('', '_blank');
  const { data, error } = await sb.storage.from('pc-files').createSignedUrl(path, 600);
  if (error || !data) { w?.close(); toast(errText(error), 'err'); return; }
  if (w) { w.opener = null; w.location.href = data.signedUrl; } else window.location.href = data.signedUrl;
}

function addQuote(o: Order) {
  const sup = h('select', null, opt('', '—'), sups.map((s) => opt(s.id, `${s.code} · ${sName(s)}`))) as HTMLSelectElement;
  const other = h('input', { placeholder: tx('quoteFrom') }) as HTMLInputElement;
  const amt = h('input', { type: 'number', min: '0', step: '0.01' }) as HTMLInputElement;
  const file = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg' }) as HTMLInputElement;
  const chosen = h('input', { type: 'checkbox', checked: o.supplier_id ? undefined : undefined }) as HTMLInputElement;
  const note = h('input') as HTMLInputElement;
  const { close } = sheet(tx('addQuote').replace('+ ', ''), [field(tx('supplier'), sup, { full: true }), field(tx('quoteFrom'), other, { full: true }), field(tx('quoteAmount'), amt),
    field(tx('quoteFile'), file, { full: true }), h('label', { class: 'chk' }, chosen, ' ', tx('chosen')), field(tx('note'), note, { full: true })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('save'))], async () => {
      let path: string | null = null;
      const f = file.files?.[0];
      if (f) {
        path = `po/${o.id}/${crypto.randomUUID()}.${f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : 'jpg'}`;
        const up = await sb.storage.from('pc-files').upload(path, f, { contentType: f.type, upsert: false });
        if (up.error) { toast(errText(up.error), 'err'); return; }
      }
      try { await rpc('pc_quote_add', { p: { order_id: o.id, supplier_id: sup.value || null, supplier_name: other.value, amount: amt.value || null, file_path: path, chosen: chosen.checked, note: note.value } });
        close(); await refresh(); } catch { /* shown */ }
    });
}

function cancelOrder(o: Order) {
  const why = h('textarea', { rows: 2, required: true }) as HTMLTextAreaElement;
  const { close } = sheet(`${tx('cancelOrder')} · ${o.ref}`, [field(tx('cancelWhy'), why, { full: true })], [h('button', { type: 'submit', class: 'btn d' }, tx('cancelOrder'))], async () => {
    if (!(await ensureMfa(root, () => render()))) return;
    try { await rpc('pc_order_cancel', { p_order: o.id, p_note: why.value }); close(); await refresh(); } catch { /* shown */ }
  });
}

/** Purchase order print, English with Thai headings, company details from Business Development settings. */
async function printOrder(o: Order, ls: OLine[]) {
  const co = ((await sb.rpc('pc_company')).data ?? {}) as Record<string, string | null>;
  const vat = Number(o.vat_pct) || 0, sub = ls.reduce((n, l) => n + Number(l.qty) * Number(l.unit_price), 0);
  document.querySelector('.printdoc')?.remove();
  const doc = h('div', { class: 'printdoc' },
    h('div', { class: 'phd' }, h('div', null, h('div', { class: 'pco' }, co.name || ''), co.name_th ? h('div', null, co.name_th) : null, h('div', { class: 'pre' }, co.address || ''),
      co.address_th ? h('div', { class: 'pre pth' }, co.address_th) : null, h('div', null, [co.tax_no ? `${tx('taxNo')} ${co.tax_no}` : null, co.phone].filter(Boolean).join(' · '))),
      h('div', { class: 'pttl' }, h('div', null, `${tx('poTitle')} / ${tx('poTitleTh')}`), h('div', null, `${tx('poNo')} ${o.ref ?? ''}`), h('div', null, `${tx('date')} ${d(o.issued_at)}`))),
    h('div', { class: 'pto' }, h('b', null, `${tx('to')}: `), o.supplier_name, o.supplier_name_th ? ` (${o.supplier_name_th})` : '', h('div', { class: 'pre' }, o.supplier_address ?? ''),
      h('div', null, [o.supplier_reg_no ? `${tx('taxNo')} ${o.supplier_reg_no}` : null, o.supplier_phone, o.supplier_email].filter(Boolean).join(' · '))),
    h('div', { class: 'pto' }, h('b', null, `${tx('deliverPrint')}: `), [o.site_name, o.site_address, o.deliver_to].filter(Boolean).join(' · '), o.deliver_by ? ` · ${tx('deliverBy')} ${d(o.deliver_by)}` : ''),
    h('table', { class: 'ptab' }, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, tx('description')), h('th', { class: 'num' }, tx('qty')), h('th', null, tx('unit')),
      h('th', { class: 'num' }, tx('unitPrice')), h('th', { class: 'num' }, tx('amount')))),
      h('tbody', null, ls.map((l) => h('tr', null, h('td', null, l.line_no), h('td', null, l.description), h('td', { class: 'num' }, l.qty), h('td', null, l.unit),
        h('td', { class: 'num' }, num(l.unit_price)), h('td', { class: 'num' }, num(Number(l.qty) * Number(l.unit_price))))))),
    h('div', { class: 'ptot' }, h('div', null, h('span', null, tx('subtotal')), h('span', null, num(sub))), h('div', null, h('span', null, `${tx('vatAmt')} ${vat}%`), h('span', null, num(sub * vat / 100))),
      h('div', null, h('b', null, tx('grand')), h('b', null, num(sub * (1 + vat / 100))))),
    o.payment_terms ? h('div', null, h('b', null, `${tx('paymentTerms')}: `), o.payment_terms) : null,
    o.note ? h('div', { class: 'pre' }, o.note) : null,
    h('div', { class: 'pterms pre' }, [cfg?.po_terms, cfg?.po_terms_th].filter(Boolean).join('\n')),
    h('div', { class: 'psig' }, ...[tx('signBuyer'), tx('signApprove'), tx('signSupplier')].map((s) => h('div', null, h('div', { class: 'line' }), s))));
  document.body.appendChild(doc);
  window.print();
}

// ---------- equipment received ----------
function intakeView() {
  const rows = intake.filter((i) => i.status === 'waiting'), done = intake.filter((i) => i.status === 'done').slice(0, 30);
  const li = (i: Intake) => h('li', null, h('div', { class: 'grow' }, h('div', null, i.description, ` × ${i.qty}`),
    h('div', { class: 'xs mut' }, [i.team.toUpperCase(), i.order_ref, i.supplier_name, i.site_name, i.holder_name ? `${tx('holder')} ${i.holder_name}` : null, d(i.created_at)].filter(Boolean).join(' · '))),
    i.status === 'waiting' ? h('button', { class: 'btn sm p', onclick: async () => { try { await rpc('pc_intake_done', { p_id: i.id, p_assets: [] }); toast(tx('saved')); await refresh(); } catch { /* shown */ } } }, tx('markDone')) : h('span', { class: 'pill grn' }, tx('markDone')));
  return [h('div', { class: 'mut sm' }, tx('intakeHelp')), h('div', { class: 'row pad0' }, h('a', { class: 'btn', href: '../assets/#register' }, tx('openAssets'))),
    card(`${tx('kIntake')} (${rows.length})`, rows.length ? h('ul', { class: 'list' }, rows.map(li)) : h('div', { class: 'empty' }, tx('none')), { flush: true }),
    done.length ? card(tx('markDone'), h('ul', { class: 'list' }, done.map(li)), { flush: true }) : null].filter(Boolean) as Node[];
}

// ---------- settings ----------
function settingsView() {
  const s = cfg!;
  const who = (v?: string | null) => h('select', null, opt('', tx('nobody')), people.map((p) => opt(p.id, `${p.full_name}${p.position ? ' · ' + p.position : ''}`, p.id === v))) as HTMLSelectElement;
  // approval chain: supervisor (from HR), IT division manager for IT items, Accounting, Managing Director (final)
  const itm = who(s.it_mgr_id), itb = who(s.it_mgr_backup_id), ac = who(s.acct_id), acb = who(s.acct_backup_id), md = who(s.md_id), mdb = who(s.md_backup_id);
  const acctSelf = h('input', { type: 'checkbox', checked: s.acct_self || undefined }) as HTMLInputElement;
  const supSelf = h('input', { type: 'checkbox', checked: s.sup_self || undefined }) as HTMLInputElement;
  const mdAbove = h('input', { type: 'number', min: '0', step: '1', value: String(s.md_above ?? 0) }) as HTMLInputElement;
  const apRow = (title: string, help: string, a: HTMLSelectElement, b: HTMLSelectElement, extra?: Node) => h('div', { class: 'apstep' },
    h('div', { class: 'b' }, title), h('div', { class: 'xs mut' }, help), h('div', { class: 'fg' }, field(tx('approver'), a), field(tx('backup'), b), extra ?? null));
  const qa = h('input', { type: 'number', min: '0', value: String(s.quotes_above) }) as HTMLInputElement, qm = h('input', { type: 'number', min: '0', max: '10', value: String(s.quotes_min) }) as HTMLInputElement;
  const ss = h('input', { type: 'checkbox', checked: s.single_source || undefined }) as HTMLInputElement;
  const rr = h('select', null, ['block', 'warn', 'off'].map((k) => opt(k, tx(('rr_' + k) as TKey), k === s.review_rule))) as HTMLSelectElement;
  const itc = h('input', { type: 'checkbox', checked: s.it_check || undefined }) as HTMLInputElement, gac = h('input', { type: 'checkbox', checked: s.ga_check || undefined }) as HTMLInputElement;
  const vat = h('input', { type: 'number', min: '0', max: '30', step: '0.01', value: String(s.vat_pct) }) as HTMLInputElement;
  const te = h('textarea', { rows: 3 }, s.po_terms ?? '') as HTMLTextAreaElement, tt = h('textarea', { rows: 3 }, s.po_terms_th ?? '') as HTMLTextAreaElement;
  return [
    card(tx('setApproval'), [h('div', { class: 'mut sm' }, tx('chainHelp')),
      h('div', { class: 'apstep' }, h('div', { class: 'b' }, `1. ${tx('apSup')}`), h('div', { class: 'xs mut' }, tx('apSupHelp')), h('label', { class: 'chk' }, supSelf, ' ', tx('supSelf')), h('div', { class: 'xs mut' }, tx('supSelfHelp'))),
      apRow(`2. ${tx('apIt')}`, tx('apItHelp'), itm, itb, h('label', { class: 'chk' }, itc, ' ', tx('itCheck'))),
      apRow(`3. ${tx('apAcct')}`, tx('apAcctHelp'), ac, acb, h('div', null, h('label', { class: 'chk' }, acctSelf, ' ', tx('supSelf')), h('div', { class: 'xs mut' }, tx('acctSelfHelp')))),
      apRow(`4. ${tx('apMd')}`, tx('apMdHelp'), md, mdb, field(tx('mdAbove'), mdAbove)),
      h('div', { class: 'xs mut' }, tx('apNobody'))] as Node[]),
    card(tx('setQuotes'), h('div', { class: 'fg' }, field(tx('quotesAbove'), qa), field(tx('quotesMin'), qm), h('label', { class: 'chk' }, ss, ' ', tx('singleOk')))),
    card(tx('setReview'), field(tx('reviewRule'), rr)),
    card(tx('setChecks'), [h('label', { class: 'chk' }, gac, ' ', tx('gaCheck'))] as Node[]),
    card(tx('setPo'), [h('div', { class: 'fg' }, field(tx('vat'), vat), field(tx('poTerms'), te, { full: true }), field(tx('poTermsTh'), tt, { full: true })), h('div', { class: 'mut sm' }, tx('company'))] as Node[]),
    h('div', { class: 'row' }, h('button', { class: 'btn p', onclick: async () => {
      if (!(await ensureMfa(root, () => render()))) return;
      try {
        cfg = await rpc<Settings>('pc_settings_save', { p: { it_mgr_id: itm.value || null, it_mgr_backup_id: itb.value || null, acct_id: ac.value || null, acct_backup_id: acb.value || null,
          md_id: md.value || null, md_backup_id: mdb.value || null, md_above: Number(mdAbove.value) || 0, sup_self: supSelf.checked, acct_self: acctSelf.checked, quotes_above: Number(qa.value), quotes_min: Number(qm.value), single_source: ss.checked, review_rule: rr.value,
          it_check: itc.checked, ga_check: gac.checked, vat_pct: Number(vat.value), po_terms: te.value, po_terms_th: tt.value } });
        toast(tx('saved')); render();
      } catch { /* shown */ }
    } }, tx('save'))),
  ];
}

void start();
