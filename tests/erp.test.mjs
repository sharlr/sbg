// ERP acceptance suite (spec §14 / §18): financial, field-service, security and reporting tests.
//   node --test tests/erp.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env, n, newTenant, ok, psql, RUN, session } from './helpers.mjs';

const today = new Date().toISOString().slice(0, 10);
const slug = `erp-${RUN}`;
const T = `/t/${slug}`;
const OWNER = { email: `owner-${RUN}@example.test`, password: 'owner-password-123' };
const TECH = { email: `tech-${RUN}@example.test`, password: 'tech-password-1234' };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const platform = session();
const tech = session();
let owner;
const id = {};

const balance = async (itemId) => (await ok(owner, 'GET', `${T}/stock/balances?itemId=${itemId}`))[0];
const report = (name, qs = '') => ok(owner, 'GET', `${T}/reports/${name}?from=2026-01-01&to=${today}${qs}`);
const plLine = async (code) => n((await report('profit-loss')).rows.find((r) => r.code === code)?.amount ?? 0);

test('setup: tenant, master data, technician with linked employee', async () => {
  await ok(platform, 'POST', '/auth/login', { email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD }, 200);
  ({ owner } = await newTenant(platform, slug, OWNER.email, OWNER.password));
  const me = await ok(owner, 'GET', '/auth/me');
  id.main = (await ok(owner, 'GET', `${T}/r/warehouses/options`))[0].id;
  const accounts = (await ok(owner, 'GET', `${T}/r/accounts?limit=200`)).items;
  const acc = (code) => accounts.find((a) => a.code === code).id;
  Object.assign(id, { bank: acc('521000'), cash: acc('571000'), rent: acc('622000') });
  id.client = (await ok(owner, 'POST', `${T}/r/clients`, { legalName: 'ABC Company', clientCode: 'ABC', paymentTermsDays: 30 })).id;
  id.location = (await ok(owner, 'POST', `${T}/r/client-locations`, { clientId: id.client, label: 'HQ', latitude: '11.588600', longitude: '43.145600', radiusMeters: 150 })).id;
  id.supplier = (await ok(owner, 'POST', `${T}/r/suppliers`, { name: 'Tech Supply' })).id;
  id.sw = (await ok(owner, 'POST', `${T}/r/items`, { code: 'SW24', name: 'Switch 24 ports', itemType: 'STOCK', sellingPrice: '20000', purchasePrice: '10000', minimumStock: '2' })).id;
  id.inst = (await ok(owner, 'POST', `${T}/r/items`, { code: 'INST', name: 'Installation', itemType: 'SERVICE' })).id;
  await ok(owner, 'POST', `${T}/r/employees`, { code: 'E001', firstName: 'Olivia', lastName: 'Owner', userId: me.user.id, monthlySalary: '150000', hourlyCost: '2000' });
  const inv = await ok(owner, 'POST', `${T}/users/invite`, { email: TECH.email, roles: ['TECHNICIAN'] });
  await ok(tech, 'POST', '/auth/invitations/accept', { token: inv.invitationUrl.split('#')[1], password: TECH.password });
  await ok(tech, 'POST', '/auth/login', TECH, 200);
  id.techEmployee = (await ok(owner, 'POST', `${T}/r/employees`, { code: 'E002', firstName: 'Tom', lastName: 'Tech', userId: inv.userId, monthlySalary: '100000', hourlyCost: '1500' })).id;
});

test('purchases update stock at moving weighted average and book payables', async () => {
  const p1 = await ok(owner, 'POST', `${T}/docs/purchases`, {
    supplierId: id.supplier, docDate: today, currencyCode: 'DJF', warehouseId: id.main, lines: [{ itemId: id.sw, description: 'Switch', qty: '10', unitPrice: '10000' }],
  });
  assert.equal((await ok(owner, 'POST', `${T}/docs/purchases/${p1.id}/post`)).status, 'POSTED');
  id.bill1 = p1.id;
  let b = await balance(id.sw);
  assert.equal(n(b.qty), 10);
  assert.equal(n(b.value), 100000);
  const p2 = await ok(owner, 'POST', `${T}/docs/purchases`, {
    supplierId: id.supplier, docDate: today, currencyCode: 'USD', rate: '177', warehouseId: id.main, lines: [{ itemId: id.sw, description: 'Switch', qty: '10', unitPrice: '100' }],
  });
  await ok(owner, 'POST', `${T}/docs/purchases/${p2.id}/post`);
  b = await balance(id.sw);
  assert.equal(n(b.qty), 20);
  assert.equal(n(b.value), 277000, 'USD purchase valued at historical rate 177');
  assert.equal(n(b.avgCost), 13850);
});

test('invoice approval posts a balanced entry (AR / revenue / VAT)', async () => {
  const inv = await ok(owner, 'POST', `${T}/docs/invoices`, {
    clientId: id.client, invoiceType: 'INSTALLATION', docDate: today, dueDate: today, currencyCode: 'DJF',
    lines: [{ itemId: id.sw, description: 'Switch', qty: '5', unitPrice: '20000', taxRate: '10' }, { itemId: id.inst, description: 'Installation', qty: '1', unitPrice: '30000', taxRate: '10' }],
  });
  assert.equal(n(inv.total), 143000);
  await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/submit`);
  const approved = await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  assert.equal(approved.status, 'APPROVED');
  id.invoice = inv.id;
  const [je] = await ok(owner, 'GET', `${T}/journals?sourceId=${inv.id}`);
  const d = je.lines.reduce((s, l) => s + n(l.debit), 0);
  const c = je.lines.reduce((s, l) => s + n(l.credit), 0);
  assert.equal(d, 143000);
  assert.equal(c, 143000);
  assert.equal((await owner.call('PATCH', `${T}/docs/invoices/${inv.id}`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'x', qty: '1', unitPrice: '1' }] })).status, 409, 'approved invoices cannot be edited');
});

test('delivery removes stock and recognises COGS at average cost', async () => {
  const d = await ok(owner, 'POST', `${T}/deliveries`, { clientId: id.client, warehouseId: id.main, deliveryDate: today, invoiceId: id.invoice, lines: [{ itemId: id.sw, qty: '5' }] });
  const [je] = await ok(owner, 'GET', `${T}/journals?sourceId=${d.id}`);
  assert.equal(je.lines.find((l) => l.account.code === '601000').debit, '69250');
  const b = await balance(id.sw);
  assert.equal(n(b.qty), 15);
  assert.equal((await owner.call('POST', `${T}/deliveries`, { clientId: id.client, warehouseId: id.main, deliveryDate: today, lines: [{ itemId: id.sw, qty: '999' }] })).status, 409, 'cannot deliver more than stock');
});

test('attendance: sequencing, GPS and server/device timestamps', async () => {
  const out = await tech.call('POST', `${T}/attendance/punch`, { eventType: 'PUNCH_OUT', lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() });
  assert.equal(out.status, 409);
  const ev = await ok(tech, 'POST', `${T}/attendance/punch`, { eventType: 'PUNCH_IN', lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() });
  assert.equal(ev.validationStatus, 'RECORDED');
  assert.ok(ev.serverTimestamp && ev.eventTimestamp);
  const me = await ok(tech, 'GET', `${T}/attendance/me`);
  assert.deepEqual(me.next, ['BREAK_START', 'PUNCH_OUT']);
});

test('location trail: employee saves own positions; managers read them, staff cannot', async () => {
  const now = Date.now();
  const r = await ok(tech, 'POST', `${T}/my/positions`, { positions: [
    { lat: 11.59, lng: 43.14, accuracy: 12, recordedAt: new Date(now - 60_000).toISOString() },
    { lat: 11.5905, lng: 43.1402, recordedAt: new Date(now).toISOString() },
    { lat: 11.6, lng: 43.15, recordedAt: new Date(now + 3_600_000).toISOString() }, // implausible future clock: dropped
  ] });
  assert.equal(r.saved, 2);
  assert.equal((await tech.call('GET', `${T}/positions`)).status, 403, 'staff cannot see everyone');
  const latest = await ok(owner, 'GET', `${T}/positions`);
  assert.equal(Number(latest.find((p) => p.employee.id === id.techEmployee).latitude), 11.5905, 'latest position per employee');
  const trail = await ok(owner, 'GET', `${T}/positions?employeeId=${id.techEmployee}`);
  assert.equal(trail.length, 2, 'ascending trail for one employee');
});

test('employee residence location persists and is returned to managers', async () => {
  await ok(owner, 'PATCH', `${T}/r/employees/${id.techEmployee}`, { homeAddress: 'Rue 5, Djibouti', latitude: '11.5721', longitude: '43.1456' });
  const e = (await ok(owner, 'GET', `${T}/r/employees?limit=200`)).items.find((x) => x.id === id.techEmployee);
  assert.equal(Number(e.latitude), 11.5721);
  assert.equal(e.homeAddress, 'Rue 5, Djibouti');
});

test('client visit: geofence, materials installed, signature, approval; delivered vs installed', async () => {
  const far = await tech.call('POST', `${T}/visits/check-in`, { clientLocationId: id.location, lat: 11.62, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() });
  assert.equal(far.status, 400);
  assert.equal(far.body.error.code, 'EXPLANATION_REQUIRED');
  const v = await ok(tech, 'POST', `${T}/visits/check-in`, { clientLocationId: id.location, lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() });
  assert.equal(v.checkInStatus, 'WITHIN_GEOFENCE');
  assert.equal((await tech.call('POST', `${T}/visits/check-in`, { clientLocationId: id.location, lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() })).status, 409, 'one open visit at a time');
  await ok(tech, 'POST', `${T}/visits/${v.id}/check-out`, {
    lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString(), workDescription: 'Installed 3 switches in rack A',
    materials: [{ itemId: id.sw, qty: 3 }], signatureData: PNG, signedBy: 'Client manager',
  });
  assert.equal((await owner.call('POST', `${T}/visits/${v.id}/approve`, {})).status, 409, 'a draft (not submitted) visit cannot be approved');
  assert.equal((await ok(tech, 'POST', `${T}/visits/${v.id}/submit`, {}, 200)).status, 'SUBMITTED', 'employee submits after editing');
  assert.equal((await tech.call('POST', `${T}/visits/${v.id}/approve`, {})).status, 403, 'technicians cannot approve');
  assert.equal((await ok(owner, 'POST', `${T}/visits/${v.id}/approve`, {})).status, 'APPROVED');
  assert.equal((await owner.call('POST', `${T}/visits/${v.id}/reject`, {})).status, 409, 'approved visits are final');

  const h = await ok(owner, 'GET', `${T}/clients/${id.client}/history`);
  const sw = h.materials.find((m) => m.code === 'SW24');
  assert.deepEqual([n(sw.delivered), n(sw.installed), n(sw.remaining)], [5, 3, 2], '5 delivered, 3 installed, 2 remaining with client');
  assert.equal(h.totals.visits, 1);

  // A missed visit, recorded afterwards: required explanation, stamped MANUAL, starts as an editable DRAFT, then submit.
  assert.equal((await tech.call('POST', `${T}/visits/manual`, { clientLocationId: id.location, checkInAt: new Date(Date.now() - 7200_000).toISOString() })).status, 400, 'manual visit needs an explanation');
  const man = await ok(tech, 'POST', `${T}/visits/manual`, { clientLocationId: id.location, checkInAt: new Date(Date.now() - 7200_000).toISOString(), checkOutAt: new Date(Date.now() - 3600_000).toISOString(), explanation: 'Phone was off', workDescription: 'Site survey' }, 200);
  assert.deepEqual([man.status, man.captureMode, man.checkInStatus], ['DRAFT', 'MANUAL', 'MANUAL'], 'manual visit is a MANUAL draft');
  await ok(tech, 'POST', `${T}/visits/${man.id}/update`, { workDescription: 'Site survey and cabling' }, 200);
  assert.equal((await ok(tech, 'POST', `${T}/visits/${man.id}/submit`, {}, 200)).status, 'SUBMITTED', 'draft can be submitted once work is filled');
});

test('technician permissions are enforced by the API', async () => {
  for (const path of ['/banking/balances', '/reports/profit-loss', '/reports/trial-balance', '/docs/invoices', '/r/accounts', '/r/employees',
    '/payroll/runs', '/users', '/expenses', '/journals', '/r/work-orders', '/r/clients', '/payments', `/clients/${id.client}/history`]) {
    assert.equal((await tech.call('GET', `${T}${path}`)).status, 403, path);
  }
  assert.equal((await tech.call('POST', `${T}/r/clients`, { legalName: 'x' })).status, 403);
  const items = await ok(tech, 'GET', `${T}/r/items`);
  assert.ok(items.items.every((i) => !('purchasePrice' in i)), 'purchase prices hidden from technicians');
  const dash = await ok(tech, 'GET', `${T}/dashboard`);
  assert.equal(dash.financial, null);
  const visits = await ok(tech, 'GET', `${T}/visits`);
  assert.ok(visits.every((v) => v.employee.id === id.techEmployee), 'technician sees own visits only');
});

test('customer payments reduce receivables (partial then full)', async () => {
  await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '100000', allocations: [{ documentId: id.invoice, amount: '100000' }] });
  let inv = await ok(owner, 'GET', `${T}/docs/invoices/${id.invoice}`);
  assert.equal(inv.status, 'PARTIALLY_PAID');
  assert.equal(n(inv.balance), 43000);
  assert.equal((await owner.call('POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '50000', allocations: [{ documentId: id.invoice, amount: '50000' }] })).status, 400, 'over-allocation rejected');
  await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '43000', allocations: [{ documentId: id.invoice, amount: '43000' }] });
  inv = await ok(owner, 'GET', `${T}/docs/invoices/${id.invoice}`);
  assert.equal(inv.status, 'PAID');
  assert.equal((await owner.call('POST', `${T}/docs/invoices/${id.invoice}/cancel`)).status, 409, 'paid invoices cannot be cancelled');
});

test('supplier payments reduce payables', async () => {
  await ok(owner, 'POST', `${T}/payments`, { direction: 'OUT', supplierId: id.supplier, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '100000', allocations: [{ documentId: id.bill1, amount: '100000' }] });
  assert.equal((await ok(owner, 'GET', `${T}/docs/purchases/${id.bill1}`)).status, 'PAID');
  const ap = await report('ap-aging');
  assert.equal(n(ap.totals.total), 177000, 'only the USD bill (at rate 177) remains payable');
});

test('foreign-currency receipt keeps historical rate and books realized FX gain', async () => {
  const inv = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'USD', rate: '177', lines: [{ itemId: id.inst, description: 'Remote support', qty: '1', unitPrice: '100' }] });
  const a = await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  assert.equal(n(a.baseTotal), 17700);
  const before = await plLine('776000');
  await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'USD', rate: '178', amount: '100', allocations: [{ documentId: inv.id, amount: '100' }] });
  assert.equal((await plLine('776000')) - before, 100, 'FX gain = 100 × (178 − 177)');
  assert.equal(n((await ok(owner, 'GET', `${T}/docs/invoices/${inv.id}`)).rate), 177, 'invoice rate unchanged');
});

test('bank transfers do not affect profit and loss', async () => {
  const before = n((await report('profit-loss')).totals.netProfit);
  await ok(owner, 'POST', `${T}/transfers`, { transferDate: today, fromAccountId: id.bank, toAccountId: id.cash, currencyCode: 'DJF', amount: '5000' });
  assert.equal(n((await report('profit-loss')).totals.netProfit), before);
  const bal = await ok(owner, 'GET', `${T}/banking/balances`);
  assert.equal(n(bal.find((b) => b.id === id.cash).baseBalance), 5000);
});

test('expenses post only after approval', async () => {
  const e = await ok(owner, 'POST', `${T}/expenses`, { expenseDate: today, expenseAccountId: id.rent, payAccountId: id.bank, description: 'Office rent', currencyCode: 'DJF', amount: '50000' });
  assert.equal(await plLine('622000'), 0, 'pending expense not in P&L');
  await ok(owner, 'POST', `${T}/expenses/${e.id}/approve`);
  assert.equal(await plLine('622000'), 50000);
});

test('cancelled transactions produce reversals', async () => {
  const inv = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'Repair', qty: '1', unitPrice: '10000' }] });
  await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  const revenueBefore = await plLine('706000');
  assert.equal((await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/cancel`)).status, 'CANCELLED');
  const [orig] = await ok(owner, 'GET', `${T}/journals?sourceId=${inv.id}`);
  assert.equal(orig.status, 'REVERSED');
  assert.equal((await ok(owner, 'GET', `${T}/journals?sourceType=REVERSAL&sourceId=${orig.id}`)).length, 1);
  assert.equal(await plLine('706000'), revenueBefore - 10000);
});

test('recurring contract invoices have duplicate-generation protection', async () => {
  await ok(owner, 'POST', `${T}/r/contracts`, { clientId: id.client, title: 'Support mensuel', amount: '25000', currencyCode: 'DJF', billingFrequency: 'MONTHLY', startDate: '2026-01-01' });
  const first = await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2026-11' });
  assert.equal(first.created.length, 1);
  const again = await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2026-11' });
  assert.equal(again.created.length, 0);
  assert.equal(again.skipped.length, 1);
  const pending = await ok(owner, 'GET', `${T}/docs/invoices?status=PENDING_APPROVAL`);
  assert.ok(pending.some((d) => d.invoiceType === 'MONTHLY_SUPPORT'), 'generated invoices await approval');
});

test('payroll: monthly inputs, CNSS/ITS, advances, approval, payment, payslips', async () => {
  const P = '2026-10';
  const e1 = (await ok(owner, 'GET', `${T}/employees/directory`)).find((e) => e.code === 'E001');
  await ok(owner, 'PATCH', `${T}/r/employees/${e1.id}`, { declaration: 'FIXED' });
  await ok(owner, 'PATCH', `${T}/r/employees/${id.techEmployee}`, { declaration: 'DECLARED', seniorityAmount: '32000', cnssAmount: '7920' });
  // cash advance before payday lands in the month's inputs
  const adv = await ok(owner, 'POST', `${T}/payroll/advances`, { employeeId: id.techEmployee, advanceDate: `${P}-05`, amount: '20000', accountId: id.bank });
  const inputs = await ok(owner, 'GET', `${T}/payroll/inputs?period=${P}`);
  assert.equal(n(inputs.find((r) => r.employeeId === id.techEmployee).input.advance), 20000);
  const tom = (x) => ok(owner, 'PUT', `${T}/payroll/inputs`, { period: P, rows: [{ employeeId: id.techEmployee, lateMinutes: 1496, advance: '60000', bonus: '19290', ...x }] });
  await tom({});
  const run = await ok(owner, 'POST', `${T}/payroll/runs`, { period: P });
  assert.equal(run.reference, `PAY-${P}-ALL`);
  assert.equal((await owner.call('POST', `${T}/payroll/runs`, { period: P })).status, 409, 'one run per reference');
  const slipOf = async () => (await ok(owner, 'GET', `${T}/payroll/runs/${run.id}`)).payslips.find((p) => p.employee.code === 'E002');
  let s = await slipOf();
  assert.deepEqual([s.cnss, s.its, s.gross, s.lateDeduction, s.net, s.netBonus].map(n), [7920, 14150, 109930, 12000, 37930, 57220], 'reference payroll row');
  await tom({ absentDays: '3' }); // editing inputs recomputes the draft: absence 10 000 before tax
  s = await slipOf();
  assert.deepEqual([s.absenceDeduction, s.its, s.gross, s.totalCost].map(n), [10000, 12650, 101430, 129290]);
  const fixed = (await ok(owner, 'GET', `${T}/payroll/runs/${run.id}`)).payslips.find((p) => p.employee.code === 'E001');
  assert.deepEqual([fixed.cnss, fixed.its, fixed.gross, fixed.netBonus].map(n), [0, 0, 150000, 150000], 'fixed pay: no CNSS/ITS');
  await tom({ absentDays: '3', advance: '500000' });
  assert.equal((await owner.call('POST', `${T}/payroll/runs/${run.id}/post`)).status, 409, 'negative net + bonus blocks approval');
  await tom({ absentDays: '3' });
  await ok(owner, 'POST', `${T}/payroll/runs/${run.id}/post`);
  assert.equal(await plLine('661000'), 129290 + 150000, 'salary expense = total cost');
  assert.equal((await owner.call('PUT', `${T}/payroll/inputs`, { period: P, rows: [{ employeeId: id.techEmployee, bonus: '1' }] })).status, 409, 'approved month is frozen');
  assert.equal((await owner.call('POST', `${T}/payroll/advances/${adv.id}/cancel`)).status, 409, 'recovered advance cannot be cancelled');
  assert.equal((await owner.call('DELETE', `${T}/payroll/runs/${run.id}`)).status, 409);
  assert.equal((await ok(owner, 'POST', `${T}/payroll/runs/${run.id}/pay`, { accountId: id.bank, date: today })).status, 'PAID');
  const slips = await ok(owner, 'GET', `${T}/payroll/payslips?period=${P}`);
  assert.equal(slips.length, 2);
  const printed = await ok(owner, 'GET', `${T}/payroll/print?ids=${slips.map((x) => x.id).join(',')}`);
  assert.deepEqual([printed.payslips.length, printed.company.payrollDaysPerMonth], [2, 30]);
  assert.equal((await tech.call('GET', `${T}/payroll/print?ids=${slips[0].id}`)).status, 403, 'salaries are confidential');
  const tb = await report('trial-balance');
  assert.equal(n(tb.totals.debit), n(tb.totals.credit));
});

test('employees import from a spreadsheet: create, then update by code', async () => {
  const row = { code: 'E900', firstName: 'Imported', lastName: 'One', branch: 'HQ', designation: 'Serveur', declaration: 'UNDECLARED', monthlySalary: '35000', hireDate: '2024-01-15' };
  assert.deepEqual(await ok(owner, 'POST', `${T}/employees/import`, { rows: [row] }), { created: 1, updated: 0 });
  assert.deepEqual(await ok(owner, 'POST', `${T}/employees/import`, { rows: [{ ...row, monthlySalary: '36000' }] }), { created: 0, updated: 1 });
  const e = (await ok(owner, 'GET', `${T}/employees/directory`)).find((x) => x.code === 'E900');
  assert.deepEqual([n(e.monthlySalary), e.declaration, e.designation.name, e.branch.code], [36000, 'UNDECLARED', 'Serveur', 'HQ']);
  assert.equal((await owner.call('POST', `${T}/employees/import`, { rows: [{ ...row, code: 'E901', branch: 'Nowhere' }] })).status, 400, 'unknown branch rejected');
  assert.equal((await tech.call('POST', `${T}/employees/import`, { rows: [row] })).status, 403);
  await ok(owner, 'PATCH', `${T}/r/employees/${e.id}`, { status: 'INACTIVE' }); // keep later payroll fixtures unchanged
});
test('ledger integrity: trial balance and balance sheet agree with the general ledger', async () => {
  const tb = await report('trial-balance');
  assert.equal(n(tb.totals.debit), n(tb.totals.credit));
  assert.equal(n(tb.totals.closing), 0);
  const bs = await ok(owner, 'GET', `${T}/reports/balance-sheet?asOf=${today}`);
  assert.equal(n(bs.totals.difference), 0, 'assets = liabilities + equity');
  const inv = await report('inventory-valuation');
  const invAcc = tb.rows.find((r) => r.code === '311000');
  assert.equal(n(inv.totals.value), n(invAcc.closing), 'stock valuation = inventory account');
  for (const name of ['cash-flow', 'ar-aging', 'tax', 'cogs', 'gross-profit', 'client-profitability', 'employees', 'suppliers', 'visits']) {
    await report(name);
  }
  const ledger = await report('ledger', `&accountId=${id.bank}`);
  assert.ok(ledger.rows.every((r) => r._source), 'ledger lines drill down to their source');
});

test('posted records are immutable at the database level; period lock is enforced', async () => {
  const db = psql(`SELECT d.database_name FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id WHERE t.slug = '${slug}'`, 'sbg_platform');
  for (const sql of ['UPDATE journal_entry_lines SET debit = debit + 1', 'DELETE FROM journal_entries', 'DELETE FROM stock_entries', 'UPDATE attendance_events SET notes = \'x\'', 'DELETE FROM audit_logs']) {
    assert.throws(() => psql(sql, db), /immutable|cannot be deleted|append-only/, sql);
  }
  assert.throws(() => psql(`BEGIN;
    INSERT INTO journal_entries (id, number, entry_date, memo, source_type) VALUES ('00000000-0000-0000-0000-000000000001', 'X-1', current_date, 'bad', 'MANUAL');
    INSERT INTO journal_entry_lines (id, entry_id, account_id, debit, credit, currency_code, fx_amount, rate)
      SELECT gen_random_uuid(), '00000000-0000-0000-0000-000000000001', id, 100, 0, 'DJF', 100, 1 FROM chart_of_accounts LIMIT 1;
    COMMIT;`, db), /unbalanced/);
  await ok(owner, 'PATCH', `${T}/settings/company`, { lockDate: '2026-01-31' });
  const locked = await owner.call('POST', `${T}/journals`, { date: '2026-01-15', memo: 'late', lines: [{ accountId: id.bank, debit: '1' }, { accountId: id.cash, credit: '1' }] });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'PERIOD_LOCKED');
  await ok(owner, 'PATCH', `${T}/settings/company`, { lockDate: null });
});

test('audit log captures important changes', async () => {
  const log = await ok(owner, 'GET', `${T}/audit?limit=200`);
  const actions = new Set(log.items.map((a) => a.action));
  for (const a of ['USER_INVITE', 'INVOICE_APPROVE', 'PAYMENT_POST', 'VISIT_APPROVED', 'EXPENSE_APPROVED', 'PAYROLL_POST', 'COMPANY_UPDATE']) {
    assert.ok(actions.has(a), a);
  }
});

// ───────── Discounts, advances and balance payments ─────────

test('discounts: line % and document % are booked net (revenue and stock cost)', async () => {
  const revenueBefore = await plLine('706000');
  const inv = await ok(owner, 'POST', `${T}/docs/invoices`, {
    clientId: id.client, docDate: today, currencyCode: 'DJF', discountType: 'PERCENT', discountValue: '10',
    lines: [{ itemId: id.inst, description: 'Installation\nSite A', qty: '2', unitPrice: '10000', taxRate: '10', discountPct: '10' },
            { itemId: id.inst, description: 'Configuration', qty: '1', unitPrice: '12000' }],
  });
  assert.deepEqual([n(inv.subtotal), n(inv.discountAmount), n(inv.taxTotal), n(inv.total)], [30000, 3000, 1620, 28620]);
  await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  assert.equal(await plLine('706000') - revenueBefore, 27000, 'revenue net of line + document discounts');
  const before = await balance(id.sw);
  const bill = await ok(owner, 'POST', `${T}/docs/purchases`, {
    supplierId: id.supplier, docDate: today, currencyCode: 'DJF', warehouseId: id.main, discountType: 'AMOUNT', discountValue: '5000',
    lines: [{ itemId: id.sw, description: 'Switch', qty: '10', unitPrice: '10000', discountPct: '10' }],
  });
  assert.equal(n(bill.total), 85000);
  await ok(owner, 'POST', `${T}/docs/purchases/${bill.id}/post`);
  assert.equal(n((await balance(id.sw)).value) - n(before.value), 85000, 'stock valued at discounted cost');
  assert.equal((await owner.call('POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', discountType: 'AMOUNT', discountValue: '999999', lines: [{ description: 'x', qty: '1', unitPrice: '10' }] })).status, 409);
  id.discountInvoice = inv.id;
});

test('advance receipt, later applied to invoices, then balance payment', async () => {
  const adv = await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '50000', reference: 'Advance' });
  let list = await ok(owner, 'GET', `${T}/advances?clientId=${id.client}`);
  assert.equal(n(list.find((p) => p.id === adv.id).unapplied), 50000);
  const mk = async (amt) => {
    const d = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'Service', qty: '1', unitPrice: String(amt) }] });
    await ok(owner, 'POST', `${T}/docs/invoices/${d.id}/approve`);
    return d.id;
  };
  const i1 = await mk(30000);
  const i2 = await mk(40000);
  assert.equal((await owner.call('POST', `${T}/payments/${adv.id}/apply`, { allocations: [{ documentId: i1, amount: '30000' }, { documentId: i2, amount: '30000' }] })).status, 400, 'cannot apply more than the advance');
  const r = await ok(owner, 'POST', `${T}/payments/${adv.id}/apply`, { allocations: [{ documentId: i1, amount: '30000' }, { documentId: i2, amount: '20000' }] });
  assert.equal(r.journalEntryId, null, 'same currency and rate: no accounting entry needed');
  assert.equal((await ok(owner, 'GET', `${T}/docs/invoices/${i1}`)).status, 'PAID');
  let d2 = await ok(owner, 'GET', `${T}/docs/invoices/${i2}`);
  assert.deepEqual([d2.status, n(d2.balance)], ['PARTIALLY_PAID', 20000]);
  list = await ok(owner, 'GET', `${T}/advances?clientId=${id.client}`);
  assert.ok(!list.some((p) => p.id === adv.id), 'fully applied advance no longer listed');
  const receipt = await ok(owner, 'GET', `${T}/payments/${adv.id}`);
  assert.deepEqual([receipt.allocations.length, n(receipt.unapplied)], [2, 0]);
  await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '20000', allocations: [{ documentId: i2, amount: '20000' }] });
  d2 = await ok(owner, 'GET', `${T}/docs/invoices/${i2}`);
  assert.deepEqual([d2.status, n(d2.balance)], ['PAID', 0], 'balance payment settles the invoice');
});

test('foreign-currency advance applied later books the exchange difference; cancelling reverses everything', async () => {
  const gainBefore = await plLine('776000');
  const adv = await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'USD', rate: '178', amount: '100' });
  const inv = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'USD', rate: '177', lines: [{ description: 'Licence', qty: '1', unitPrice: '100' }] });
  await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  const r = await ok(owner, 'POST', `${T}/payments/${adv.id}/apply`, { allocations: [{ documentId: inv.id, amount: '100' }] });
  assert.ok(r.journalEntryId);
  assert.equal(await plLine('776000') - gainBefore, 100, 'gain = 100 × (178 − 177) at application');
  await ok(owner, 'POST', `${T}/payments/${adv.id}/cancel`);
  assert.equal(await plLine('776000'), gainBefore, 'exchange difference reversed with the payment');
  assert.equal((await ok(owner, 'GET', `${T}/docs/invoices/${inv.id}`)).status, 'APPROVED', 'invoice reopened');
  const tb = await report('trial-balance');
  assert.equal(n(tb.totals.debit), n(tb.totals.credit));
});

test('one receipt across several invoices with bank charges, excess kept as advance, file attached', async () => {
  const mk = async (price) => {
    const inv = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'Rent', qty: '1', unitPrice: price }] });
    await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
    return inv.id;
  };
  const [a, b] = [await mk('26700'), await mk('10000')];
  const chargesBefore = await plLine('631000');
  const p = await ok(owner, 'POST', `${T}/payments`, {
    direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '40000', bankCharges: '500',
    notes: 'Cheque 123', allocations: [{ documentId: a, amount: '26700' }, { documentId: b, amount: '10000' }],
  });
  assert.equal(n(p.bankCharges), 500);
  assert.deepEqual([(await ok(owner, 'GET', `${T}/docs/invoices/${a}`)).status, (await ok(owner, 'GET', `${T}/docs/invoices/${b}`)).status], ['PAID', 'PAID']);
  assert.equal(await plLine('631000') - chargesBefore, 500, 'bank charges booked as an expense');
  assert.equal(n((await ok(owner, 'GET', `${T}/payments/${p.id}`)).unapplied), 3300, 'excess kept as advance');
  const tb = await report('trial-balance');
  assert.equal(n(tb.totals.debit), n(tb.totals.credit));
  assert.equal((await owner.call('POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '100', bankCharges: '100' })).status, 400, 'charges cannot eat the whole receipt');
  const pdf = Buffer.from('%PDF-1.4 cheque scan').toString('base64');
  await ok(owner, 'POST', `${T}/files/payment/${p.id}`, { fileName: 'cheque.pdf', data: pdf });
  assert.equal((await ok(owner, 'GET', `${T}/files/payment/${p.id}`)).items.length, 1);
  assert.equal((await tech.call('GET', `${T}/files/payment/${p.id}`)).status, 403, 'technicians cannot see payment files');
});

test('supplier advance applied to a later bill', async () => {
  const adv = await ok(owner, 'POST', `${T}/payments`, { direction: 'OUT', supplierId: id.supplier, paymentDate: today, accountId: id.bank, currencyCode: 'DJF', amount: '10000' });
  const bill = await ok(owner, 'POST', `${T}/docs/purchases`, { supplierId: id.supplier, docDate: today, currencyCode: 'DJF', lines: [{ description: 'Cables', qty: '1', unitPrice: '15000' }] });
  await ok(owner, 'POST', `${T}/docs/purchases/${bill.id}/post`);
  assert.equal(n((await ok(owner, 'GET', `${T}/advances?supplierId=${id.supplier}`)).find((p) => p.id === adv.id).unapplied), 10000);
  await ok(owner, 'POST', `${T}/payments/${adv.id}/apply`, { allocations: [{ documentId: bill.id, amount: '10000' }] });
  const b = await ok(owner, 'GET', `${T}/docs/purchases/${bill.id}`);
  assert.deepEqual([b.status, n(b.balance)], ['PARTIALLY_PAID', 5000]);
  assert.equal((await tech.call('GET', `${T}/advances?supplierId=${id.supplier}`)).status, 403, 'technicians cannot see advances');
});
// ───────── Naming series, secondary print identity, profile ─────────

test('naming series: custom pattern with yearly reset; invalid patterns refused', async () => {
  assert.equal((await owner.call('PATCH', `${T}/settings/numbering/INV`, { pattern: 'INV-{####}', resetPeriod: 'YEARLY' })).status, 409, 'yearly reset needs a year token');
  assert.equal((await owner.call('PATCH', `${T}/settings/numbering/INV`, { pattern: 'INV-{YYYY}' })).status, 409, 'counter required');
  const s = await ok(owner, 'PATCH', `${T}/settings/numbering/INV`, { pattern: 'INV-{YYYY}-{####}', resetPeriod: 'YEARLY', nextNumber: 1 });
  const year = today.slice(0, 4);
  assert.equal(s.preview, `INV-${year}-0001`);
  const a = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'x', qty: '1', unitPrice: '100' }] });
  const b = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'y', qty: '1', unitPrice: '100' }] });
  assert.deepEqual([a.number, b.number], [`INV-${year}-0001`, `INV-${year}-0002`]);
  const list = await ok(owner, 'GET', `${T}/settings/numbering`);
  assert.equal(list.find((x) => x.code === 'INV').preview, `INV-${year}-0003`);
  // Next year starts at 0001; back-dating into this year afterwards continues this year's numbers (no duplicate).
  const next = `${Number(year) + 1}`;
  const c = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: `${next}-02-01`, currencyCode: 'DJF', lines: [{ description: 'z', qty: '1', unitPrice: '100' }] });
  const d = await ok(owner, 'POST', `${T}/docs/invoices`, { clientId: id.client, docDate: today, currencyCode: 'DJF', lines: [{ description: 'w', qty: '1', unitPrice: '100' }] });
  assert.deepEqual([c.number, d.number], [`INV-${next}-0001`, `INV-${year}-0003`]);
  await ok(owner, 'POST', `${T}/docs/invoices/${c.id}/cancel`);
  await ok(owner, 'POST', `${T}/docs/invoices/${d.id}/cancel`);
});

test('secondary print identity is stored and returned with documents', async () => {
  await ok(owner, 'PATCH', `${T}/settings/company`, { altCompanyName: 'NEXUS SOLUTIONS', altLogoData: 'data:image/png;base64,iVBORw0KGgo=' });
  const doc = await ok(owner, 'GET', `${T}/docs/invoices/${id.invoice}`);
  assert.equal(doc.company.altCompanyName, 'NEXUS SOLUTIONS');
  assert.ok(doc.company.altLogoData.startsWith('data:image/png'));
  const ctx = await ok(owner, 'GET', `${T}/context`);
  assert.ok(!('altLogoData' in ctx.company) && !('logoData' in ctx.company), 'logos are not sent on every page');
  assert.equal((await owner.call('PATCH', `${T}/settings/company`, { altLogoData: 'https://evil.example/x.png' })).status, 400, 'only embedded images');
});

test('profile: display name, avatar, password change signs out other sessions', async () => {
  await ok(tech, 'PATCH', '/auth/me', { displayName: 'Tom TECH', avatarData: 'data:image/jpeg;base64,/9j/4AAQ' });
  const me = await ok(tech, 'GET', '/auth/me');
  assert.equal(me.user.displayName, 'Tom TECH');
  assert.equal((await ok(tech, 'GET', `${T}/context`)).user.name, 'Tom TECH');
  const other = session();
  await ok(other, 'POST', '/auth/login', TECH, 200);
  assert.equal((await tech.call('POST', '/auth/me/password', { currentPassword: 'wrong-password-xx', newPassword: 'another-password-1' })).status, 400);
  await ok(tech, 'POST', '/auth/me/password', { currentPassword: TECH.password, newPassword: 'another-password-1' }, 200);
  assert.equal((await other.call('GET', '/auth/me')).status, 401, 'other session revoked');
  assert.equal((await tech.call('GET', '/auth/me')).status, 200, 'current session kept');
  assert.equal((await session().login(TECH.email, 'another-password-1')).status, 200);
});
test('support contract discount is carried onto each generated invoice', async () => {
  const client = await ok(owner, 'POST', `${T}/r/clients`, { legalName: 'Discounted Client' });
  await ok(owner, 'POST', `${T}/r/contracts`, { clientId: client.id, title: 'Monthly IT Support', description: 'Helpdesk and on-site visits', amount: '110000', currencyCode: 'DJF', billingFrequency: 'MONTHLY', startDate: '2026-01-01', discountType: 'PERCENT', discountValue: '10' });
  await ok(owner, 'POST', `${T}/r/contracts`, { clientId: client.id, title: 'Bad discount', amount: '1000', currencyCode: 'DJF', billingFrequency: 'MONTHLY', startDate: '2026-01-01', discountType: 'AMOUNT', discountValue: '5000' });
  const r = await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2026-12' });
  assert.ok(r.skipped.some((s) => s.contract === 'Bad discount' && /exceed/.test(s.reason)), 'over-large discount is skipped with a reason');
  const inv = (await ok(owner, 'GET', `${T}/docs/invoices?clientId=${client.id}`))[0];
  assert.deepEqual([n(inv.subtotal), n(inv.discountAmount), n(inv.total), inv.discountType], [110000, 11000, 99000, 'PERCENT']);
  const full = await ok(owner, 'GET', `${T}/docs/invoices/${inv.id}`);
  assert.equal(full.lines[0].description, 'Monthly IT Support\nFor December 2026\nHelpdesk and on-site visits');
  await ok(owner, 'POST', `${T}/docs/invoices/${inv.id}/approve`);
  const [je] = await ok(owner, 'GET', `${T}/journals?sourceId=${inv.id}`);
  assert.equal(je.lines.filter((l) => l.account.code === '706000').reduce((s, l) => s + n(l.credit), 0), 99000, 'revenue booked net of the contract discount');
});
test('a cancelled contract invoice can be regenerated for the same period (live duplicates still blocked)', async () => {
  const client = await ok(owner, 'POST', `${T}/r/clients`, { legalName: 'Regen Client' });
  await ok(owner, 'POST', `${T}/r/contracts`, { clientId: client.id, title: 'IT SUPPORT', amount: '50000', currencyCode: 'DJF', billingFrequency: 'MONTHLY', startDate: '2026-01-01' });
  await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2027-01' });
  const first = (await ok(owner, 'GET', `${T}/docs/invoices?clientId=${client.id}`))[0];
  assert.equal((await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2027-01' })).created.length, 0, 'live duplicate blocked');
  await ok(owner, 'POST', `${T}/docs/invoices/${first.id}/cancel`);
  const again = await ok(owner, 'POST', `${T}/contracts/generate-invoices`, { period: '2027-01' });
  assert.equal(again.created.length, 1, 'regenerated after cancellation');
  const live = (await ok(owner, 'GET', `${T}/docs/invoices?clientId=${client.id}`)).filter((d) => d.status !== 'CANCELLED');
  const full = await ok(owner, 'GET', `${T}/docs/invoices/${live[0].id}`);
  assert.equal(full.lines[0].description, 'IT SUPPORT\nFor January 2027');
});
test('users: username sign-in, profile fields, branch access, deactivate / reactivate', async () => {
  const roles = ['ACCOUNTANT'];
  assert.equal((await owner.call('POST', `${T}/users`, { username: 'x', fullName: 'Bad', roles })).status, 400, 'username too short');
  assert.equal((await owner.call('POST', `${T}/users`, { username: `nopw-${RUN}`, fullName: 'No Way', roles })).status, 400, 'needs a password or an email');
  const branch = (await ok(owner, 'GET', `${T}/r/branches/options`))[0].id;
  const u = await ok(owner, 'POST', `${T}/users`, {
    username: `Amina.${RUN}`, fullName: 'Amina Hassan', designation: 'Accountant', language: 'fr', theme: 'dark',
    allBranches: false, branchIds: [branch], roles, password: 'amina-password-12',
  });
  assert.equal(u.invitationUrl, undefined, 'active immediately when a password is set');
  const amina = session();
  assert.equal((await amina.login(`amina.${RUN}`, 'amina-password-12')).status, 200, 'signs in with the (lower-cased) username');
  const me = await ok(amina, 'GET', '/auth/me');
  assert.deepEqual([me.user.username, me.user.email, me.user.theme, me.user.locale], [`amina.${RUN}`, null, 'dark', 'fr']);
  assert.equal((await ok(amina, 'GET', `${T}/context`)).user.name, 'Amina Hassan');
  const row = (await ok(owner, 'GET', `${T}/users`)).find((x) => x.userId === u.userId);
  assert.deepEqual([row.fullName, row.designation, row.allBranches, row.branchIds, row.roles], ['Amina Hassan', 'Accountant', false, [branch], roles]);

  await ok(owner, 'PUT', `${T}/users/${u.userId}`, { designation: 'Chief accountant', allBranches: true, roles: ['ACCOUNTANT', 'SALES_EMPLOYEE'] });
  assert.equal((await owner.call('PUT', `${T}/users/${u.userId}`, { allBranches: false, branchIds: [] })).status, 400, 'a branch is required');
  await ok(owner, 'PUT', `${T}/users/${u.userId}`, { active: false });
  assert.ok([403, 404].includes((await amina.call('GET', `${T}/context`)).status), 'deactivated user loses access');
  await ok(owner, 'PUT', `${T}/users/${u.userId}`, { active: true });
  assert.equal((await amina.call('GET', `${T}/context`)).status, 200, 'reactivated');
  const ownerId = (await ok(owner, 'GET', '/auth/me')).user.id;
  assert.equal((await owner.call('PUT', `${T}/users/${ownerId}`, { active: false })).status, 409, 'cannot deactivate yourself');
  assert.equal((await owner.call('POST', `${T}/users`, { username: `amina.${RUN}`, fullName: 'Dup', roles, password: 'another-password-1' })).status, 409, 'already a member');
  await ok(owner, 'PUT', `${T}/users/${u.userId}`, { password: 'amina-new-pass-12' });
  assert.equal((await amina.call('GET', '/auth/me')).status, 401, 'password reset signs the user out');
  assert.equal((await amina.login(`amina.${RUN}`, 'amina-new-pass-12')).status, 200);
  id.amina = u.userId;
  id.aminaSession = amina;
});

test('connected users: live sessions with current module; an admin can sign one out', async () => {
  await ok(id.aminaSession, 'GET', `${T}/docs/invoices`);
  const list = await ok(owner, 'GET', `${T}/sessions`);
  const s = list.find((x) => x.user.id === id.amina);
  assert.ok(s, 'the user appears as connected');
  assert.equal(s.module, 'docs/invoices');
  assert.ok(list.some((x) => x.current), 'own session flagged');
  assert.equal((await owner.call('POST', `${T}/sessions/${list.find((x) => x.current).id}/revoke`)).status, 409, 'not your own session');
  assert.equal((await tech.call('GET', `${T}/sessions`)).status, 403);
  await ok(owner, 'POST', `${T}/sessions/${s.id}/revoke`, undefined, 200);
  assert.equal((await id.aminaSession.call('GET', '/auth/me')).status, 401, 'signed out');
});

test('audit trail: module / action / user filters with readable descriptions', async () => {
  const facets = await ok(owner, 'GET', `${T}/audit/facets`);
  assert.ok(facets.modules.includes('USER') && facets.actions.includes('CREATE'));
  const created = await ok(owner, 'GET', `${T}/audit?module=USER&action=CREATE`);
  assert.ok(created.items.length >= 1 && created.items.every((a) => a.action === 'USER_CREATE'));
  assert.match(created.items[0].description, /Amina Hassan|amina/);
  assert.ok(created.items[0].user?.name, 'actor resolved to a name');
  const clients = await ok(owner, 'GET', `${T}/audit?module=CLIENTS&action=CREATE&limit=200`);
  assert.ok(clients.items.some((a) => a.description === 'ABC Company'));
  const ownerId = (await ok(owner, 'GET', '/auth/me')).user.id;
  const mine = await ok(owner, 'GET', `${T}/audit?userId=${ownerId}&limit=5`);
  assert.ok(mine.items.every((a) => a.user?.id === ownerId));
  assert.equal((await owner.call('GET', `${T}/audit?module=x;drop`)).status, 400);
});

test('attachments: signed contract upload, content-type check, download, permissions', async () => {
  const contract = (await ok(owner, 'GET', `${T}/r/contracts?limit=1`)).items[0];
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const up = await ok(owner, 'POST', `${T}/files/contract/${contract.id}`, { fileName: '../../Signed contract "2027".pdf', data: pdf.toString('base64'), note: 'Signed' });
  assert.equal(up.fileName, 'Signed contract 2027.pdf', 'path and quotes stripped');
  assert.equal(up.mimeType, 'application/pdf');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  assert.equal((await owner.call('POST', `${T}/files/contract/${contract.id}`, { fileName: 'fake.pdf', data: png.toString('base64') })).status, 400, 'content must match the extension');
  assert.equal((await owner.call('POST', `${T}/files/contract/${contract.id}`, { fileName: 'x.exe', data: pdf.toString('base64') })).status, 400, 'type not allowed');
  const list = await ok(owner, 'GET', `${T}/files/contract/${contract.id}`);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].data, undefined, 'list never ships file bytes');
  const res = await fetch(`${env.PUBLIC_APP_URL}/api/v1${T}/files/contract/${contract.id}/${up.id}`, { headers: { cookie: owner.cookie() } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), pdf);
  assert.equal((await tech.call('GET', `${T}/files/contract/${contract.id}`)).status, 403);
  assert.equal((await owner.call('GET', `${T}/files/invoice/${contract.id}`)).status, 404, 'unknown entity type');
  await ok(owner, 'DELETE', `${T}/files/contract/${contract.id}/${up.id}`);
  assert.equal((await ok(owner, 'GET', `${T}/files/contract/${contract.id}`)).items.length, 0);
});

test('organisation: receipt channels drive the payment account and the receipt mode', async () => {
  const methods = (await ok(owner, 'GET', `${T}/r/payment-methods?limit=50`)).items;
  const cash = methods.find((m) => m.code === 'CASH');
  assert.ok(cash && methods.some((m) => m.code === 'WAAFI'), 'default channels seeded');
  assert.equal(cash.accountId, id.cash);
  const p = await ok(owner, 'POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, methodId: cash.id, currencyCode: 'DJF', amount: '1000' });
  const full = await ok(owner, 'GET', `${T}/payments/${p.id}`);
  assert.deepEqual([full.account.code, full.method.code], ['571000', 'CASH']);
  const waafi = methods.find((m) => m.code === 'WAAFI');
  assert.equal((await owner.call('POST', `${T}/payments`, { direction: 'IN', clientId: id.client, paymentDate: today, methodId: waafi.id, currencyCode: 'DJF', amount: '1' })).status, 400, 'channel without account needs one');
  const le = await ok(owner, 'POST', `${T}/r/legal-entities`, { code: 'NXS', name: 'Nexus Solutions SARL' });
  assert.ok(le.id);
  const pa = (await ok(owner, 'GET', `${T}/r/payment-accounts?limit=50`)).items;
  assert.ok(pa.every((a) => a.isBank || a.isCash) && pa.length >= 2, 'payment accounts = bank & cash accounts');
});

test('chart of accounts tree: groups, parents, rolled-up balances, no posting to groups', async () => {
  const group = await ok(owner, 'POST', `${T}/r/accounts`, { code: '520000', name: 'Banks', accountType: 'ASSET', isGroup: true });
  await ok(owner, 'PATCH', `${T}/r/accounts/${id.bank}`, { parentId: group.id });
  assert.equal((await owner.call('PATCH', `${T}/r/accounts/${id.cash}`, { parentId: id.bank })).status, 400, 'parent must be a group');
  assert.equal((await owner.call('PATCH', `${T}/r/accounts/${group.id}`, { parentId: id.bank })).status, 400, 'no cycles / non-group parent');
  const income = (await ok(owner, 'GET', `${T}/r/accounts?limit=200`)).items.find((a) => a.code === '706000');
  assert.equal((await owner.call('PATCH', `${T}/r/accounts/${income.id}`, { parentId: group.id })).status, 400, 'same account type required');
  const tree = await ok(owner, 'GET', `${T}/accounts/tree`);
  const bank = tree.accounts.find((a) => a.id === id.bank);
  assert.equal(bank.parentId, group.id);
  assert.ok(n(bank.balance) !== 0, 'bank has postings');
  assert.ok(Math.abs(tree.accounts.reduce((s, a) => s + n(a.balance), 0)) < 0.01, 'books balance');
  const posted = await owner.call('POST', `${T}/journals`, { date: today, memo: 'to group', lines: [{ accountId: group.id, debit: '1' }, { accountId: id.cash, credit: '1' }] });
  assert.ok([400, 409].includes(posted.status), 'posting to a group account is refused');
  assert.equal((await owner.call('DELETE', `${T}/r/accounts/${group.id}`)).status, 409, 'group with children cannot be deleted');
  await ok(owner, 'PATCH', `${T}/r/accounts/${id.bank}`, { parentId: null });
});

test('secondary print format carries its own address and contacts', async () => {
  await ok(owner, 'PATCH', `${T}/settings/company`, { altAddress: 'Rue de Venise\nDjibouti', altPhone: '+253 21 00 00 00', altEmail: 'contact@nexus.example', altWebsite: 'www.nexus.example' });
  const c = await ok(owner, 'GET', `${T}/settings/company`);
  assert.deepEqual([c.altAddress, c.altPhone, c.altEmail, c.altWebsite], ['Rue de Venise\nDjibouti', '+253 21 00 00 00', 'contact@nexus.example', 'www.nexus.example']);
  assert.equal((await owner.call('PATCH', `${T}/settings/company`, { altEmail: 'not-an-email' })).status, 400);
});

const isoDay = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test('recurring expenses & income: schedules, due list, record (fixed / variable), skip, undo, pause', async () => {
  const accounts = (await ok(owner, 'GET', `${T}/r/accounts?limit=200`)).items;
  const rentAcc = accounts.find((a) => a.code === '622000').id;
  const rentalIncome = await ok(owner, 'POST', `${T}/r/accounts`, { code: '708000', name: 'Rental income', accountType: 'INCOME' });
  assert.equal((await owner.call('POST', `${T}/r/recurring-entries`, { kind: 'EXPENSE', name: 'Bad', accountId: rentalIncome.id, currencyCode: 'DJF', frequency: 'MONTHLY', startDate: today })).status, 400, 'expense needs an expense account');
  assert.equal((await owner.call('POST', `${T}/r/recurring-entries`, { kind: 'INCOME', name: 'Bad', accountId: rentalIncome.id, supplierId: id.supplier, currencyCode: 'DJF', frequency: 'MONTHLY', startDate: today })).status, 400, 'income is not linked to a supplier');
  const rent = await ok(owner, 'POST', `${T}/r/recurring-entries`, { kind: 'EXPENSE', name: 'Office rent', supplierId: id.supplier, accountId: rentAcc, payAccountId: id.bank, amount: '50000', currencyCode: 'DJF', frequency: 'MONTHLY', startDate: isoDay(-40) });
  const power = await ok(owner, 'POST', `${T}/r/recurring-entries`, { kind: 'EXPENSE', name: 'Electricity', accountId: rentAcc, payAccountId: id.cash, currencyCode: 'DJF', frequency: 'MONTHLY', startDate: isoDay(1) });
  const house = await ok(owner, 'POST', `${T}/r/recurring-entries`, { kind: 'INCOME', name: 'House rent', clientId: id.client, accountId: rentalIncome.id, payAccountId: id.bank, amount: '80000', currencyCode: 'DJF', frequency: 'MONTHLY', startDate: isoDay(-2) });

  const due = await ok(owner, 'GET', `${T}/recurring/due`);
  const rentDue = due.filter((o) => o.entry.id === rent.id);
  assert.ok(rentDue.length >= 2 && rentDue[0].overdue, 'past periods are overdue');
  assert.match(rentDue[0].label, /^For \w+ \d{4}$/);
  const powerDue = due.find((o) => o.entry.id === power.id);
  assert.ok(powerDue.dueSoon && powerDue.entry.amount === null, 'variable amount, due within the reminder window');
  assert.equal((await tech.call('GET', `${T}/recurring/due`)).status, 403);

  const bell = await ok(owner, 'GET', `${T}/notifications`);
  assert.ok(bell.items.some((i) => i.type === 'RECURRING_EXPENSE' && i.title.startsWith('Electricity')), 'reminder in the bell');

  assert.equal((await owner.call('POST', `${T}/recurring/due/${powerDue.id}/record`, {})).status, 400, 'variable amount must be entered');
  assert.equal((await ok(owner, 'GET', `${T}/recurring/due`)).find((o) => o.id === powerDue.id).status, 'PENDING', 'failed record left it pending');
  const rec = await ok(owner, 'POST', `${T}/recurring/due/${powerDue.id}/record`, { amount: '12345', note: 'Bill 0042' });
  const exp = (await ok(owner, 'GET', `${T}/expenses`)).find((e) => e.id === rec.expenseId);
  assert.equal(exp.status, 'PENDING', 'waits for approval by default');
  assert.match(exp.description, /^Electricity — For \w+ \d{4} \(Bill 0042\)$/);

  const r1 = await ok(owner, 'POST', `${T}/recurring/due/${rentDue[0].id}/record`, { approve: true });
  assert.equal((await owner.call('POST', `${T}/recurring/due/${rentDue[0].id}/record`, { approve: true })).status, 409, 'no double recording');
  const [je] = await ok(owner, 'GET', `${T}/journals?sourceId=${r1.expenseId}`);
  assert.equal(n(je.lines.find((l) => l.account.code === '622000').debit), 50000, 'approved and posted at once');

  await ok(owner, 'POST', `${T}/recurring/due/${rentDue[1].id}/skip`, { note: 'Paid yearly in advance' }, 200);
  await ok(owner, 'POST', `${T}/recurring/due/${rentDue[1].id}/reopen`, undefined, 200);

  const houseDue = (await ok(owner, 'GET', `${T}/recurring/due`)).find((o) => o.entry.id === house.id);
  const inc = await ok(owner, 'POST', `${T}/recurring/due/${houseDue.id}/record`, {});
  const [ije] = await ok(owner, 'GET', `${T}/journals?sourceId=${houseDue.id}`);
  assert.equal(ije.sourceType, 'RECURRING');
  assert.equal(n(ije.lines.find((l) => l.account.code === '708000').credit), 80000);
  assert.ok(inc.journalEntryId);
  await ok(owner, 'POST', `${T}/recurring/due/${houseDue.id}/reopen`, undefined, 200);
  assert.equal((await ok(owner, 'GET', `${T}/journals?sourceType=REVERSAL&sourceId=${ije.id}`)).length, 1, 'income reversed on undo');

  await ok(owner, 'PATCH', `${T}/r/recurring-entries/${rent.id}`, { status: 'PAUSED' });
  assert.ok(!(await ok(owner, 'GET', `${T}/recurring/due`)).some((o) => o.entry.id === rent.id), 'paused schedule has no pending periods');
  assert.ok((await ok(owner, 'GET', `${T}/recurring/due?status=DONE`)).some((o) => o.id === rentDue[0].id), 'recorded period kept in history');
});

test('tasks & meetings: assignment rules, reminders, status by assignee, repeat, partial edit', async () => {
  const soon = new Date(Date.now() + 10 * 60_000).toISOString();
  assert.equal((await owner.call('POST', `${T}/tasks`, { kind: 'MEETING', title: 'No time' })).status, 400, 'a meeting needs a start');
  const meeting = await ok(owner, 'POST', `${T}/tasks`, { kind: 'MEETING', title: 'Weekly ops meeting', startAt: soon, remindMinutes: 15, assigneeIds: [id.techEmployee], location: 'HQ', priority: 'HIGH' });
  const bell = await ok(tech, 'GET', `${T}/notifications`);
  assert.ok(bell.items.some((i) => i.id === meeting.id && i.type === 'MEETING'), 'participant reminded');
  assert.ok((await ok(tech, 'GET', `${T}/tasks`)).some((t) => t.id === meeting.id && t.assignees[0].name === 'Tom Tech'));
  assert.equal((await tech.call('PATCH', `${T}/tasks/${meeting.id}`, { title: 'Hijacked' })).status, 400, 'assignee cannot edit');
  await ok(tech, 'POST', `${T}/tasks/${meeting.id}/status`, { status: 'IN_PROGRESS' }, 200);

  const ownerEmp = (await ok(owner, 'GET', `${T}/tasks/people`)).find((p) => p.me).id;
  assert.equal((await tech.call('POST', `${T}/tasks`, { title: 'Boss job', assigneeIds: [ownerEmp] })).status, 400, 'only managers assign others');
  const own = await ok(tech, 'POST', `${T}/tasks`, { title: 'Order cables', assigneeIds: [id.techEmployee], dueAt: new Date(Date.now() - 3_600_000).toISOString() });
  assert.ok((await ok(tech, 'GET', `${T}/notifications`)).items.some((i) => i.id === own.id && i.severity === 'bad'), 'overdue flagged');
  const secret = await ok(owner, 'POST', `${T}/tasks`, { title: 'Owner only', assigneeIds: [ownerEmp] });
  assert.ok(!(await ok(tech, 'GET', `${T}/tasks?scope=all`)).some((t) => t.id === secret.id), 'non-managers only see their own');
  assert.ok((await ok(owner, 'GET', `${T}/tasks?scope=all`)).some((t) => t.id === own.id), 'managers see everything');
  assert.equal((await tech.call('POST', `${T}/tasks/${secret.id}/status`, { status: 'DONE' })).status, 404);

  const due = '2027-01-31T08:00:00.000Z';
  const rep = await ok(owner, 'POST', `${T}/tasks`, { title: 'Monthly backup check', dueAt: due, repeat: 'MONTHLY', priority: 'URGENT' });
  await ok(owner, 'PATCH', `${T}/tasks/${rep.id}`, { title: 'Monthly backup check (server)' });
  const after = (await ok(owner, 'GET', `${T}/tasks?scope=all`)).find((t) => t.id === rep.id);
  assert.deepEqual([after.priority, after.repeat], ['URGENT', 'MONTHLY'], 'editing one field keeps the others');
  const done = await ok(owner, 'POST', `${T}/tasks/${rep.id}/status`, { status: 'DONE' }, 200);
  const next = (await ok(owner, 'GET', `${T}/tasks?scope=all`)).find((t) => t.id === done.nextId);
  assert.equal(next.dueAt, '2027-02-28T08:00:00.000Z', 'next month, clamped');
  await ok(owner, 'DELETE', `${T}/tasks/${next.id}`);
  assert.equal((await tech.call('DELETE', `${T}/tasks/${meeting.id}`)).status, 400);
});

test('leave: working days, holidays, balance, approval, carry-over, permissions', async () => {
  const s = await ok(tech, 'GET', `${T}/leave/settings`);
  assert.deepEqual(s.weekendDays, [5]);
  assert.ok(s.types.some((t) => t.code === 'ANNUAL' && t.tracksBalance) && !s.canApprove && s.myEmployee.id === id.techEmployee);
  await ok(owner, 'POST', `${T}/r/public-holidays`, { holidayDate: '2027-01-06', name: 'Test holiday' });
  assert.equal((await ok(tech, 'GET', `${T}/leave/count?start=2027-01-04&end=2027-01-10`)).days, 5, 'Friday and the holiday excluded');
  const r = await ok(tech, 'POST', `${T}/leave/requests`, { leaveType: 'ANNUAL', startDate: '2027-01-04', endDate: '2027-01-10', reason: 'Family' });
  assert.equal(n(r.days), 5);
  assert.equal((await tech.call('POST', `${T}/leave/requests`, { leaveType: 'ANNUAL', startDate: '2027-01-09', endDate: '2027-01-12' })).status, 409, 'overlap');
  assert.equal((await tech.call('POST', `${T}/leave/requests`, { leaveType: 'ANNUAL', startDate: '2027-12-30', endDate: '2028-01-02' })).status, 400, 'spans two years');
  assert.equal((await tech.call('POST', `${T}/leave/requests`, { leaveType: 'ANNUAL', startDate: '2027-01-08', endDate: '2027-01-08' })).status, 400, 'a rest day only');
  assert.equal((await tech.call('POST', `${T}/leave/requests`, { leaveType: 'ANNUAL', startDate: '2027-02-01', endDate: '2027-03-31' })).status, 400, 'more than the balance');
  let [b] = await ok(tech, 'GET', `${T}/leave/balances?year=2027`);
  assert.deepEqual([b.types[0].entitled, b.types[0].pending, b.types[0].remaining], [30, 5, 30]);
  assert.equal((await tech.call('POST', `${T}/leave/requests/${r.id}/approve`)).status, 403);
  assert.ok((await ok(owner, 'GET', `${T}/notifications`)).items.some((i) => i.type === 'LEAVE_APPROVAL' && i.id === r.id));
  await ok(owner, 'POST', `${T}/leave/requests/${r.id}/approve`, {}, 200);
  [b] = await ok(tech, 'GET', `${T}/leave/balances?year=2027`);
  assert.deepEqual([b.types[0].taken, b.types[0].remaining], [5, 25]);
  await ok(tech, 'POST', `${T}/leave/requests`, { leaveType: 'SICK', startDate: '2027-03-01', endDate: '2027-03-31' });
  assert.equal((await tech.call('POST', `${T}/leave/requests/${r.id}/cancel`)).status, 409, 'approved leave is cancelled by a manager');
  await ok(owner, 'PUT', `${T}/leave/entitlements`, { employeeId: id.techEmployee, year: 2027, leaveType: 'ANNUAL', days: '20' });
  [b] = await ok(tech, 'GET', `${T}/leave/balances?year=2027`);
  assert.equal(b.types[0].remaining, 15);
  await ok(owner, 'POST', `${T}/leave/carry-over`, { year: 2027 }, 200);
  const next = (await ok(owner, 'GET', `${T}/leave/balances?year=2028`)).find((x) => x.employee.id === id.techEmployee);
  assert.deepEqual([next.types[0].carried, next.types[0].remaining], [15, 45]);
  assert.ok((await ok(tech, 'GET', `${T}/leave/requests`)).every((x) => x.employeeId === id.techEmployee), 'staff only see their own requests');
  assert.ok((await ok(owner, 'GET', `${T}/leave/requests?month=2027-01`)).some((x) => x.id === r.id), 'absence calendar');
  await ok(owner, 'POST', `${T}/leave/requests/${r.id}/cancel`, { note: 'Changed plans' }, 200);
  [b] = await ok(tech, 'GET', `${T}/leave/balances?year=2027`);
  assert.equal(b.types[0].taken, 0, 'cancelled leave gives the days back');
});
test('customer statement: all transactions or unpaid only, consistent balances', async () => {
  const all = await ok(owner, 'GET', `${T}/statement?clientId=${id.client}&from=2026-01-01&to=${today}`);
  const s = all.summary;
  assert.ok(all.rows.some((r) => r.type === 'INVOICE') && all.rows.some((r) => r.type === 'PAYMENT'));
  assert.equal(n(s.balance), n(s.opening) + n(s.invoiced) - n(s.paid), 'opening + invoiced − paid = balance due');
  assert.equal(n(all.rows.at(-1).balance), n(s.balance), 'running balance ends on the balance due');
  const later = await ok(owner, 'GET', `${T}/statement?clientId=${id.client}&from=${isoDay(1)}&to=${isoDay(2)}`);
  assert.equal(n(later.summary.opening), n(s.balance), 'what was due becomes the next opening balance');
  const unpaid = await ok(owner, 'GET', `${T}/statement?clientId=${id.client}&from=2026-01-01&to=${today}&mode=UNPAID`);
  const open = (await ok(owner, 'GET', `${T}/docs/invoices?clientId=${id.client}`))
    .filter((d) => ['APPROVED', 'SENT', 'PARTIALLY_PAID'].includes(d.status) && d.currencyCode === unpaid.currency);
  assert.equal(unpaid.rows.length, open.length, 'only open invoices');
  assert.equal(n(unpaid.summary.balance), open.reduce((t, d) => t + n(d.total) - n(d.paidAmount), 0));
  assert.equal((await owner.call('GET', `${T}/statement?clientId=${id.client}&from=2026-05-01&to=2026-01-01`)).status, 400);
  assert.equal((await tech.call('GET', `${T}/statement?clientId=${id.client}&from=2026-01-01&to=${today}`)).status, 403);
});
test('recurring invoices: profile with item lines creates invoices on schedule, once per period', async () => {
  const profile = {
    clientId: id.client, name: 'Monthly CCTV maintenance', reference: 'PO-77', frequency: 'MONTHLY', startDate: today, paymentTermsDays: 15,
    subject: 'CCTV maintenance contract', notes: 'Thank you for your business.', terms: 'ALL MATERIALS HAVE ONE YEAR GUARANTEE', currencyCode: 'DJF',
    discountType: 'PERCENT', discountValue: '10',
    lines: [{ itemId: id.inst, description: 'Preventive visit', qty: '2', unitPrice: '25000' }, { description: 'SIM recharge', qty: '1', unitPrice: '5000', taxRate: '10' }],
  };
  assert.equal((await owner.call('POST', `${T}/recurring-invoices`, { ...profile, startDate: isoDay(-1) })).status, 400, 'no back-dated start');
  assert.equal((await owner.call('POST', `${T}/recurring-invoices`, { ...profile, lines: [] })).status, 400);
  assert.equal((await tech.call('GET', `${T}/recurring-invoices`)).status, 403);
  const p = await ok(owner, 'POST', `${T}/recurring-invoices`, profile);
  let one = await ok(owner, 'GET', `${T}/recurring-invoices/${p.id}`);
  assert.equal(one.invoices.length, 1, 'first invoice created on the start date');
  const inv = await ok(owner, 'GET', `${T}/docs/invoices/${one.invoices[0].id}`);
  assert.deepEqual([inv.status, inv.subject, inv.reference, inv.lines.length], ['PENDING_APPROVAL', 'CCTV maintenance contract', 'PO-77', 2]);
  assert.equal(n(inv.total), 49950, '55000 − 10% = 49500, + 10% tax on the discounted SIM line (450)');
  assert.match(inv.notes, /Thank you[\s\S]*ONE YEAR GUARANTEE/);
  assert.equal(Math.round((new Date(inv.dueDate) - new Date(inv.docDate)) / 86_400_000), 15);
  await ok(owner, 'GET', `${T}/docs/invoices`);
  const row = (await ok(owner, 'GET', `${T}/recurring-invoices`)).find((r) => r.id === p.id);
  assert.deepEqual([row.invoices, n(row.total)], [1, 49950], 'viewing again creates nothing new');
  assert.ok(new Date(row.nextDate) > new Date(today), 'next date is next month');

  // Simulate time passing: two earlier periods become due and are created exactly once.
  const tdbName = psql(`SELECT d.database_name FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id WHERE t.slug = '${slug}'`, 'sbg_platform');
  psql(`UPDATE recurring_invoices SET start_date = start_date - interval '2 months' WHERE id = '${p.id}'`, tdbName);
  await Promise.all([ok(owner, 'GET', `${T}/recurring-invoices`), ok(owner, 'GET', `${T}/docs/invoices`)]);
  one = await ok(owner, 'GET', `${T}/recurring-invoices/${p.id}`);
  assert.equal(one.invoices.length, 3, 'catch-up without duplicates, even with concurrent requests');

  // Management page data: customer card, preview of the next invoice, activity, extra invoice outside the schedule.
  assert.equal(one.client.legalName, 'ABC Company');
  assert.equal(one.preview.lines.length, 2);
  assert.equal(n(one.preview.total), 49950);
  assert.ok(new Date(one.nextDate) > new Date(today));
  assert.ok(['CREATE', 'GENERATE'].every((a) => one.activities.some((x) => x.action === a)));
  assert.equal(n(one.unpaid), 0, 'nothing approved yet');
  const extra = await ok(owner, 'POST', `${T}/recurring-invoices/${p.id}/invoice`, undefined, 200);
  const again = await ok(owner, 'GET', `${T}/recurring-invoices/${p.id}`);
  assert.equal(again.invoices.length, 4);
  assert.equal(again.nextDate, one.nextDate, 'an extra invoice does not move the schedule');
  assert.ok(again.activities.some((x) => x.action === 'MANUAL' && x.data.number === extra.number));

  await ok(owner, 'POST', `${T}/recurring-invoices/${p.id}/stop`, undefined, 200);
  assert.equal((await ok(owner, 'GET', `${T}/recurring-invoices`)).find((r) => r.id === p.id).nextDate, null);
  await ok(owner, 'PUT', `${T}/recurring-invoices/${p.id}`, { ...profile, startDate: one.startDate.slice(0, 10), name: 'Renamed' }, 200);
  assert.equal((await owner.call('PUT', `${T}/recurring-invoices/${p.id}`, { ...profile, startDate: isoDay(-90) })).status, 400, 'cannot move the start into the past');
  await ok(owner, 'POST', `${T}/recurring-invoices/${p.id}/delete`, undefined, 200);
  assert.ok(!(await ok(owner, 'GET', `${T}/recurring-invoices`)).some((r) => r.id === p.id));
});
test('backups: manual backup, schedule, download, restore (with safety copy) — runs last', async () => {
  assert.equal((await tech.call('GET', `${T}/backups`)).status, 403);
  const sched = await ok(owner, 'PUT', `${T}/backups/schedule`, { timeOfDay: '00:00', retentionDays: 30, enabled: true });
  assert.ok(new Date(sched.nextRunAt) > new Date(), 'next run in the future');
  assert.equal((await owner.call('PUT', `${T}/backups/schedule`, { timeOfDay: '25:00', retentionDays: 30, enabled: true })).status, 400);
  const b = await ok(owner, 'POST', `${T}/backups`);
  assert.equal(b.kind, 'MANUAL');
  assert.ok(b.sizeBytes > 1000);
  const res = await fetch(`${env.PUBLIC_APP_URL}/api/v1${T}/backups/${b.id}/download`, { headers: { cookie: owner.cookie() } });
  assert.equal(res.status, 200);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), 'PGDMP', 'pg_dump custom format');
  const probe = await ok(owner, 'POST', `${T}/r/clients`, { legalName: `After backup ${RUN}` });
  assert.equal((await owner.call('POST', `${T}/backups/${b.id}/restore`, { confirm: 'wrong' })).status, 400, 'typed confirmation required');
  const r = await ok(owner, 'POST', `${T}/backups/${b.id}/restore`, { confirm: slug }, 200);
  assert.equal(r.restored, b.version);
  assert.equal((await owner.call('GET', `${T}/r/clients/${probe.id}`)).status, 404, 'data after the backup is gone');
  assert.ok((await ok(owner, 'GET', `${T}/r/clients?q=ABC`)).items.length >= 1, 'earlier data is back');
  const list = await ok(owner, 'GET', `${T}/backups`);
  assert.ok(list.items.some((x) => x.version === r.safetyVersion && x.kind === 'PRE_RESTORE'), 'safety backup kept');
  const audit = await ok(owner, 'GET', `${T}/audit?module=BACKUP&action=RESTORE`);
  assert.equal(audit.items.length, 1, 'restore recorded in the restored audit trail');
  await ok(owner, 'DELETE', `${T}/backups/${b.id}`);
  assert.ok(!(await ok(owner, 'GET', `${T}/backups`)).items.some((x) => x.id === b.id));
});
test('assigning a work order adds one reminder for the technicians, kept in step with reassignment', async () => {
  const wo = await ok(owner, 'POST', `${T}/r/work-orders`, { clientId: id.client, title: 'Fix the access point', scheduledDate: today, priority: 'HIGH' });
  const mine = async (s) => (await ok(s, 'GET', `${T}/tasks?status=open`)).filter((t) => t.workOrderId === wo.id);
  await ok(owner, 'PUT', `${T}/work-orders/${wo.id}/assignees`, { employeeIds: [id.techEmployee] }, 200);
  const [r] = await mine(tech);
  assert.equal(r.kind, 'REMINDER');
  assert.equal(r.title, `${wo.number} — Fix the access point`);
  assert.equal(r.priority, 'HIGH');
  assert.ok((await ok(tech, 'GET', `${T}/notifications`)).items.some((i) => i.id === r.id), 'technician sees it in the bell');

  const ownerEmp = (await ok(owner, 'GET', `${T}/tasks/people`)).find((p) => p.me).id;
  await ok(owner, 'PUT', `${T}/work-orders/${wo.id}/assignees`, { employeeIds: [id.techEmployee, ownerEmp] }, 200);
  const all = (await ok(owner, 'GET', `${T}/tasks?scope=all`)).filter((t) => t.workOrderId === wo.id);
  assert.equal(all.length, 1, 'reassigning updates the same reminder');
  assert.deepEqual(all[0].assigneeIds.sort(), [id.techEmployee, ownerEmp].sort());

  await ok(owner, 'PUT', `${T}/work-orders/${wo.id}/assignees`, { employeeIds: [ownerEmp] }, 200);
  assert.equal((await mine(tech)).length, 0, 'unassigned technician no longer reminded');
  await ok(owner, 'PATCH', `${T}/r/work-orders/${wo.id}`, { status: 'CANCELLED' });
  assert.ok(!(await ok(owner, 'GET', `${T}/notifications`)).items.some((i) => i.id === r.id), 'cancelled work order: reminder hidden');
  await ok(owner, 'PUT', `${T}/work-orders/${wo.id}/assignees`, { employeeIds: [] }, 200);
  assert.equal((await ok(owner, 'GET', `${T}/tasks?scope=all&status=done`)).find((t) => t.id === r.id)?.status, 'CANCELLED', 'nobody assigned: reminder cancelled');
});

test('client IT: inventory, change log, encrypted credentials with audited reveal', async () => {
  const other = (await ok(owner, 'POST', `${T}/r/clients`, { legalName: 'Other Co', clientCode: 'OTH', paymentTermsDays: 0 })).id;
  const cats = await ok(owner, 'GET', `${T}/r/asset-categories/options`);
  const catId = (name) => cats.find((c) => c.label === name).id;
  const fw = await ok(owner, 'POST', `${T}/r/client-assets`, { clientId: id.client, categoryId: catId('Firewall'), name: 'FW-01', brand: 'Fortinet', model: 'FortiGate 60F', serialNumber: 'FGT60F123', ipAddress: '192.168.1.1', status: 'ACTIVE' });
  assert.equal((await owner.call('POST', `${T}/r/client-changes`, { clientId: other, assetId: fw.id, changeDate: today, changeType: 'UPGRADED', description: 'x' })).status, 400, 'equipment of another client refused');
  const ch = await ok(owner, 'POST', `${T}/r/client-changes`, {
    clientId: id.client, assetId: fw.id, changeDate: today, changeType: 'UPGRADED', description: 'Firmware 7.2 → 7.4', requestedBy: 'Client manager', requestedAt: today, performedById: id.techEmployee, itemId: id.sw, quantity: '1',
  });

  const SECRET = 'S3cr3t!-fw-admin';
  const cred = await ok(owner, 'POST', `${T}/client-credentials`, { clientId: id.client, assetId: fw.id, label: 'Firewall admin', host: 'https://192.168.1.1', username: 'admin', password: SECRET });
  assert.equal(cred.hasPassword, true);
  assert.ok(!JSON.stringify(cred).includes(SECRET) && !('secretEnc' in cred), 'create response never carries the secret');
  const it = await ok(owner, 'GET', `${T}/clients/${id.client}/it`);
  assert.ok(!JSON.stringify(it).includes(SECRET), 'listing never carries the secret');
  assert.equal(it.assets[0].name, 'FW-01');
  assert.deepEqual([it.changes[0].id, it.changes[0].performedBy, it.changes[0].asset], [ch.id, 'Tom Tech', 'FW-01']);
  const db = psql(`SELECT d.database_name FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id WHERE t.slug = '${slug}'`, 'sbg_platform');
  assert.ok(!psql(`SELECT secret_enc FROM client_credentials WHERE id = '${cred.id}'`, db).includes(SECRET), 'stored encrypted');
  assert.equal((await ok(owner, 'POST', `${T}/client-credentials/${cred.id}/reveal`, {}, 200)).password, SECRET);
  assert.equal((await tech.call('POST', `${T}/client-credentials/${cred.id}/reveal`, {})).status, 403, 'technicians need credentials.read');
  assert.equal((await tech.call('GET', `${T}/clients/${id.client}/it`)).status, 403);
  await ok(owner, 'PATCH', `${T}/client-credentials/${cred.id}`, { notes: 'rotated quarterly' });
  assert.equal((await ok(owner, 'POST', `${T}/client-credentials/${cred.id}/reveal`, {}, 200)).password, SECRET, 'edit without password keeps it');
  const audit = await ok(owner, 'GET', `${T}/audit?limit=200`);
  assert.ok(JSON.stringify(audit).includes('CREDENTIAL_REVEAL'), 'reveal audited');
  assert.ok(!JSON.stringify(audit).includes(SECRET), 'audit never stores the secret');
});

test('knowledge library: any employee shares a how-to; word search; who to ask', async () => {
  const people = await ok(tech, 'GET', `${T}/knowledge/people`);
  const tom = people.find((p) => p.label === 'Tom Tech');
  const a = await ok(tech, 'POST', `${T}/r/kb-articles`, {
    title: 'How to install a FortiGate firewall', category: 'FIREWALL', tags: 'fortigate, vpn',
    problem: 'New site needs a firewall', solution: '1. Factory reset\n2. Set WAN', commands: 'config system interface\n edit wan1', expertId: tom.id,
  });
  const found = await ok(owner, 'GET', `${T}/knowledge?q=${encodeURIComponent('fortigate WAN')}`);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].id, found[0].author, found[0].expert.name], [a.id, 'Tom Tech', 'Tom Tech']);
  assert.equal((await ok(owner, 'GET', `${T}/knowledge?q=printer`)).length, 0);
  assert.equal((await ok(owner, 'GET', `${T}/knowledge?category=FIREWALL`)).length, 1);
  await ok(owner, 'PATCH', `${T}/r/kb-articles/${a.id}`, { solution: '1. Factory reset\n2. Set WAN\n3. Add VPN' });
  assert.match((await ok(tech, 'GET', `${T}/knowledge`))[0].solution, /Add VPN/);
});

test('out-of-office trips: start/end with GPS, one open at a time, record afterwards, manager review', async () => {
  const now = () => new Date().toISOString();
  const t = await ok(tech, 'POST', `${T}/trips`, { purpose: 'PURCHASE', destination: 'Electro Shop, Rue de Paris', plan: 'Buy 2 switches', lat: 11.59, lng: 43.14, accuracy: 12, deviceTimestamp: now() });
  assert.deepEqual([t.status, t.captureMode, t.number.startsWith('SOR-')], ['IN_PROGRESS', 'LIVE', true]);
  assert.equal((await tech.call('POST', `${T}/trips`, { purpose: 'OTHER', destination: 'Elsewhere', deviceTimestamp: now() })).status, 409, 'one open trip at a time');
  assert.equal((await tech.call('POST', `${T}/trips/${t.id}/approve`, {})).status, 403, 'employees cannot approve');
  const ended = await ok(tech, 'POST', `${T}/trips/${t.id}/end`, { outcome: 'Bought 2 switches', amountSpent: '24000', lat: 11.588, lng: 43.145, accuracy: 10, deviceTimestamp: now() }, 200);
  assert.deepEqual([ended.status, Number(ended.amountSpent)], ['SUBMITTED', 24000]);
  assert.equal((await tech.call('POST', `${T}/trips/${t.id}/end`, { outcome: 'again', deviceTimestamp: now() })).status, 409);

  const h = (x) => new Date(Date.now() - x * 3_600_000).toISOString();
  assert.equal((await tech.call('POST', `${T}/trips`, { purpose: 'PROSPECTING', destination: 'Port company', startAt: h(3) })).status, 400, 'past trip needs end + outcome');
  assert.equal((await tech.call('POST', `${T}/trips`, { purpose: 'PROSPECTING', destination: 'Port company', startAt: h(1), endAt: h(-2), outcome: 'x y z' })).status, 400, 'no future end');
  const past = await ok(tech, 'POST', `${T}/trips`, { purpose: 'SITE_SURVEY', destination: 'New warehouse, PK12', contactName: 'Mr Ali', contactPhone: '77 00 00 00', startAt: h(4), endAt: h(2), outcome: 'Measured the site; needs 3 APs' });
  assert.deepEqual([past.status, past.captureMode], ['SUBMITTED', 'MANUAL']);

  const pending = await ok(owner, 'GET', `${T}/trips?status=SUBMITTED`);
  assert.ok([t.id, past.id].every((x) => pending.some((p) => p.id === x)));
  assert.equal((await ok(owner, 'POST', `${T}/trips/${t.id}/approve`, {}, 200)).status, 'APPROVED');
  assert.equal((await ok(owner, 'POST', `${T}/trips/${past.id}/reject`, { note: 'Please log it live next time' }, 200)).status, 'REJECTED');
  assert.equal((await owner.call('POST', `${T}/trips/${t.id}/reject`, {})).status, 409, 'reviewed trips are final');
  const mine = await ok(tech, 'GET', `${T}/trips`);
  assert.ok(mine.every((x) => x.employee.id === id.techEmployee), 'employees only see their own trips');
});

test('client inventory: spreadsheet import (update by serial), report filters', async () => {
  const past = '2024-01-31'; const future = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const rows = [
    { client: 'ABC', site: 'HQ', category: 'switch', name: 'SW-CORE', brand: 'Cisco', model: 'C9200', serialNumber: 'CIS-001', warrantyEnd: past },
    { client: 'abc company', category: 'Access point', name: 'AP-01', brand: 'Ubiquiti', serialNumber: 'UBI-001', warrantyEnd: future },
    { client: 'ABC', name: 'Office 365', category: 'LICENSE', status: 'active' },
  ];
  assert.deepEqual(await ok(owner, 'POST', `${T}/client-inventory/import`, { rows }, 200), { created: 3, updated: 0 });
  assert.deepEqual(await ok(owner, 'POST', `${T}/client-inventory/import`, { rows: [{ ...rows[0], model: 'C9300' }] }, 200), { created: 0, updated: 1 }, 'same serial updates');
  const bad1 = await owner.call('POST', `${T}/client-inventory/import`, { rows: [{ client: 'Nobody', name: 'X' }] });
  assert.equal(bad1.status, 400); assert.match(bad1.body.error.message, /Row 2: unknown client/);
  assert.equal((await owner.call('POST', `${T}/client-inventory/import`, { rows: [{ client: 'ABC', site: 'Moon base', name: 'X' }] })).status, 400, 'site must belong to the client');
  assert.equal((await tech.call('POST', `${T}/client-inventory/import`, { rows })).status, 403);

  const all = await ok(owner, 'GET', `${T}/client-inventory?clientId=${id.client}`);
  const sw = all.items.find((a) => a.serialNumber === 'CIS-001');
  assert.deepEqual([sw.model, sw.site, sw.client.legalName, sw.category.name], ['C9300', 'HQ', 'ABC Company', 'Switch'], 'category matched by name, any case');
  const names = async (qs) => (await ok(owner, 'GET', `${T}/client-inventory?${qs}`)).items.map((a) => a.name).sort();
  assert.deepEqual(await names(`warranty=expired&categoryId=${sw.categoryId}`), ['SW-CORE']);
  assert.equal(all.items.find((a) => a.name === 'AP-01').category.name, 'Access point');
  assert.deepEqual(await names('warranty=soon'), ['AP-01']);
  assert.deepEqual(await names('brand=ubiquiti'), ['AP-01']);
  assert.deepEqual(await names('q=c9300'), ['SW-CORE']);
  assert.ok((await names('warranty=none')).includes('Office 365'));
});

test('working hours per employee; dashboard attendance overview', async () => {
  const wd = ((new Date().getUTCDay() + 6) % 7) + 1; // today's ISO weekday
  const notToday = [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== wd).slice(0, 1);
  assert.equal((await owner.call('PUT', `${T}/employees/${id.techEmployee}/schedule`, { workStart: '08:00', workEnd: '09:00', breakMinutes: 90, weekendDays: notToday })).status, 400, 'break longer than the day');
  assert.equal((await owner.call('PUT', `${T}/employees/${id.techEmployee}/schedule`, { workStart: '8h', workEnd: '17:00', breakMinutes: 0, weekendDays: [] })).status, 400);
  const s = await ok(owner, 'PUT', `${T}/employees/${id.techEmployee}/schedule`, { workStart: '07:30', workEnd: '16:30', breakMinutes: 60, weekendDays: notToday });
  assert.deepEqual([s.workStart, s.workEnd, s.breakMinutes, s.weekendDays], ['07:30', '16:30', 60, notToday]);
  assert.equal((await tech.call('PUT', `${T}/employees/${id.techEmployee}/schedule`, s)).status, 403);
  assert.equal((await tech.call('GET', `${T}/attendance/overview`)).status, 403);

  const o = await ok(owner, 'GET', `${T}/attendance/overview?from=${today.slice(0, 8)}01&to=${today}`);
  const tom = o.todayList.find((x) => x.employeeId === id.techEmployee);
  assert.ok(['PRESENT', 'LEFT'].includes(tom.status), `technician punched today: ${tom.status}`);
  assert.deepEqual([tom.workStart, tom.workEnd], ['07:30', '16:30']);
  const row = o.rows.find((x) => x.employeeId === id.techEmployee);
  assert.ok(row.daysPresent >= 1 && row.expectedHours === row.scheduledDays * 8, 'expected = scheduled days × (9 h − 1 h break)');
  assert.equal(o.totals.employees, o.todayList.length);
  assert.equal((await owner.call('GET', `${T}/attendance/overview?from=2026-05-01&to=2026-01-01`)).status, 400);
});

test('inventory categories are a managed list; credentials module lists across clients without secrets', async () => {
  const nas = await ok(owner, 'POST', `${T}/r/asset-categories`, { name: 'Video wall', isActive: true });
  assert.equal((await owner.call('POST', `${T}/r/asset-categories`, { name: 'video WALL' })).status, 400, 'duplicate names refused');
  const a = await ok(owner, 'POST', `${T}/r/client-assets`, { clientId: id.client, categoryId: nas.id, name: 'Lobby wall', status: 'ACTIVE' });
  await ok(owner, 'PATCH', `${T}/r/asset-categories/${nas.id}`, { name: 'Video walls' });
  assert.equal((await ok(owner, 'GET', `${T}/client-inventory?categoryId=${nas.id}`)).items[0].category.name, 'Video walls', 'rename shows everywhere');
  assert.equal((await owner.call('DELETE', `${T}/r/asset-categories/${nas.id}`)).status, 409, 'category in use cannot be deleted');
  await ok(owner, 'PATCH', `${T}/r/asset-categories/${nas.id}`, { isActive: false });
  assert.equal((await owner.call('POST', `${T}/r/client-assets`, { clientId: id.client, categoryId: nas.id, name: 'Wall 2', status: 'ACTIVE' })).status, 400, 'inactive category not offered for new equipment');
  await ok(owner, 'PATCH', `${T}/r/client-assets/${a.id}`, { name: 'Lobby video wall', categoryId: nas.id }); // keeping it on existing equipment is fine
  assert.deepEqual(await ok(owner, 'POST', `${T}/client-inventory/import`, { rows: [{ client: 'ABC', name: 'Badge reader', category: 'Access control' }] }, 200), { created: 1, updated: 0 });
  assert.ok((await ok(owner, 'GET', `${T}/r/asset-categories/options`)).some((c) => c.label === 'Access control'), 'import adds unknown categories');

  const list = await ok(owner, 'GET', `${T}/client-credentials`);
  assert.ok(list.items.length >= 1 && list.items.every((c) => !('secretEnc' in c) && c.client?.legalName), 'no secrets, client attached');
  assert.equal((await ok(owner, 'GET', `${T}/client-credentials?clientId=${id.client}`)).items[0].clientId, id.client);
  assert.equal((await tech.call('GET', `${T}/client-credentials`)).status, 403, 'module restricted by credentials.read');
  assert.equal((await tech.call('GET', `${T}/client-credentials/assets?clientId=${id.client}`)).status, 403);
  assert.ok((await ok(owner, 'GET', `${T}/client-credentials/assets?clientId=${id.client}`)).some((x) => x.name === 'FW-01'));
});

test('bell: clicking marks seen (not counted), snooze hides until a time, per user', async () => {
  const ownerEmp = (await ok(owner, 'GET', `${T}/tasks/people`)).find((p) => p.me).id;
  const r = await ok(owner, 'POST', `${T}/tasks`, { kind: 'REMINDER', title: 'Call supplier', dueAt: new Date(Date.now() - 60_000).toISOString(), assigneeIds: [ownerEmp, id.techEmployee] });
  const key = `REMINDER:${r.id}`;
  const bell = async (s) => ok(s, 'GET', `${T}/notifications`);
  const before = await bell(owner);
  const item = before.items.find((i) => i.key === key);
  assert.equal(item.seen, false);
  await ok(owner, 'POST', `${T}/notifications/seen`, { keys: [key] }, 200);
  const after = await bell(owner);
  assert.equal(after.count, before.count - 1, 'seen items are not counted');
  assert.equal(after.items.find((i) => i.key === key).seen, true, 'but stay in the list');
  assert.equal((await bell(tech)).items.find((i) => i.key === key).seen, false, 'seen is per user');

  assert.equal((await owner.call('POST', `${T}/notifications/snooze`, { key, until: new Date(Date.now() - 1000).toISOString() })).status, 400);
  assert.equal((await owner.call('POST', `${T}/notifications/seen`, { keys: ['bad key'] })).status, 400);
  await ok(owner, 'POST', `${T}/notifications/snooze`, { key, until: new Date(Date.now() + 3_600_000).toISOString() }, 200);
  assert.ok(!(await bell(owner)).items.some((i) => i.key === key), 'snoozed: hidden');
  assert.ok((await bell(tech)).items.some((i) => i.key === key), 'other assignee still sees it');
  // When the snooze ends it comes back unread with a new ring key.
  psql(`UPDATE notification_states SET snoozed_until = now() - interval '1 minute' WHERE item_key = '${key}'`, psql(`SELECT d.database_name FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id WHERE t.slug = '${slug}'`, 'sbg_platform'));
  const back = (await bell(owner)).items.find((i) => i.key === key);
  assert.deepEqual([back.seen, back.ringKey !== key], [false, true]);
});

test('employment types: unpaid intern has no salary; unpaid intern & freelancer stay out of payroll; freelancer presence = tasks', async () => {
  assert.equal((await owner.call('POST', `${T}/r/employees`, { code: 'INT1', firstName: 'Ina', lastName: 'Intern', employmentType: 'INTERN_UNPAID', monthlySalary: '20000' })).status, 400);
  const intern = await ok(owner, 'POST', `${T}/r/employees`, { code: 'INT1', firstName: 'Ina', lastName: 'Intern', employmentType: 'INTERN_UNPAID', hireDate: '2026-09-01', contractEnd: '2027-02-28' });
  assert.equal((await owner.call('PATCH', `${T}/r/employees/${intern.id}`, { contractEnd: '2026-01-01' })).status, 400, 'contract ends before hire');
  const paid = await ok(owner, 'POST', `${T}/r/employees`, { code: 'INT2', firstName: 'Paul', lastName: 'Paid', employmentType: 'INTERN_PAID', monthlySalary: '30000' });
  const free = await ok(owner, 'POST', `${T}/r/employees`, { code: 'FRL1', firstName: 'Fred', lastName: 'Lance', employmentType: 'FREELANCER', monthlySalary: '90000' });
  const inputs = await ok(owner, 'GET', `${T}/payroll/inputs?period=2031-01`);
  assert.ok(inputs.some((r) => r.employeeId === paid.id), 'paid intern in payroll');
  assert.ok(!inputs.some((r) => [intern.id, free.id].includes(r.employeeId)), 'unpaid intern and freelancer excluded');
  const o = await ok(owner, 'GET', `${T}/attendance/overview`);
  assert.equal(o.todayList.find((x) => x.employeeId === free.id).status, 'NO_TASK', 'freelancer never "not punched"');
  assert.equal(o.rows.find((x) => x.employeeId === free.id).absentDays, 0);
  for (const e of [intern, paid, free]) await ok(owner, 'PATCH', `${T}/r/employees/${e.id}`, { status: 'INACTIVE' }); // keep later fixtures unchanged
});

test('exchange rates quoted per day; cross-currency transfer with charges and exchange difference', async () => {
  const day = '2026-06-15';
  assert.equal((await owner.call('POST', `${T}/exchange-rates/day`, { date: day, quote: 'USD', rates: { INR: '92' } })).status, 400, 'base currency rate required');
  const saved = await ok(owner, 'POST', `${T}/exchange-rates/day`, { date: day, quote: 'USD', rates: { DJF: '178', INR: '92', AED: '3.6725' } }, 200);
  assert.deepEqual(saved.rates, { USD: '178', INR: '1.93478261', AED: '48.46834581' });
  const on = await ok(owner, 'GET', `${T}/exchange-rates/on?date=2026-06-20`);
  assert.equal(Number(on.rates.find((r) => r.currencyCode === 'INR').rate), 1.93478261, 'latest rate on or before the date');

  const inr = await ok(owner, 'POST', `${T}/r/accounts`, { code: '521900', name: 'Bank of India (INR)', accountType: 'ASSET', isBank: true, currencyCode: 'INR', isActive: true });
  const pl = async () => ({ charges: await plLine('631000'), loss: await plLine('676000'), gain: await plLine('776000') });
  const before = await pl();
  // Send 100 000 DJF + 1 500 DJF fee; India receives 51 000 INR. At 1.93478261: 51 000 INR = 98 673.91 DJF → loss 1 326.09.
  assert.equal((await owner.call('POST', `${T}/transfers`, { transferDate: day, fromAccountId: id.bank, toAccountId: inr.id, amount: '100000' })).status, 400, 'amount received required across currencies');
  const t = await ok(owner, 'POST', `${T}/transfers`, { transferDate: day, fromAccountId: id.bank, toAccountId: inr.id, amount: '100000', charges: '1500', receivedAmount: '51000', memo: 'Funding India office' });
  assert.deepEqual([t.currencyCode, t.toCurrencyCode, Number(t.toAmount), Number(t.charges), Number(t.toRate)], ['DJF', 'INR', 51000, 1500, 1.93478261]);
  const after = await pl();
  assert.equal(Math.round((after.charges - before.charges) * 100) / 100, 1500);
  assert.equal(Math.round((after.loss - before.loss) * 100) / 100, 1326.09);
  const bal = (await ok(owner, 'GET', `${T}/banking/balances`)).find((a) => a.id === inr.id);
  assert.deepEqual([Number(bal.fxBalance), Number(bal.baseBalance)], [51000, 98673.91]);

  // Same currency: the receiving bank keeps 200 → booked as bank charges, no exchange difference.
  const c0 = await plLine('631000');
  await ok(owner, 'POST', `${T}/transfers`, { transferDate: today, fromAccountId: id.bank, toAccountId: id.cash, amount: '10000', receivedAmount: '9800' });
  assert.equal(Math.round((await plLine('631000') - c0) * 100) / 100, 200);
  assert.equal((await owner.call('POST', `${T}/transfers`, { transferDate: today, fromAccountId: id.bank, toAccountId: id.cash, amount: '100', receivedAmount: '200' })).status, 400);
  // Typed rates saved for the date when asked.
  await ok(owner, 'POST', `${T}/transfers`, { transferDate: '2026-06-16', fromAccountId: inr.id, toAccountId: id.bank, amount: '1000', receivedAmount: '1950', rate: '1.95', saveRates: true });
  assert.equal(Number((await ok(owner, 'GET', `${T}/exchange-rates/on?date=2026-06-16`)).rates.find((r) => r.currencyCode === 'INR').rate), 1.95);
  const tb = await report('trial-balance');
  assert.equal(n(tb.totals?.debit ?? 0), n(tb.totals?.credit ?? 0), 'books still balance');
});

test('date / time display settings: company, overridden by the user branch', async () => {
  const ctx = async () => (await ok(owner, 'GET', `${T}/context`)).dates;
  assert.deepEqual(await ctx(), { dateFormat: 'DD/MM/YYYY', timeFormat: '24h', timezone: 'Africa/Djibouti' });
  assert.equal((await owner.call('PATCH', `${T}/settings/company`, { timezone: 'Mars/Olympus' })).status, 400);
  assert.equal((await owner.call('PATCH', `${T}/settings/company`, { dateFormat: 'whatever' })).status, 400);
  await ok(owner, 'PATCH', `${T}/settings/company`, { dateFormat: 'YYYY-MM-DD', timeFormat: '12h' });
  assert.deepEqual(await ctx(), { dateFormat: 'YYYY-MM-DD', timeFormat: '12h', timezone: 'Africa/Djibouti' });

  const company = (await ok(owner, 'GET', `${T}/r/legal-entities/options`))[0].id;
  assert.equal((await owner.call('POST', `${T}/r/branches`, { code: 'IN', name: 'India', legalEntityId: company, timezone: 'Nowhere/City' })).status, 400);
  assert.equal((await owner.call('POST', `${T}/r/branches`, { code: 'IN2', name: 'No company' })).status, 400, 'a branch needs a company');
  const india = await ok(owner, 'POST', `${T}/r/branches`, { code: 'IN', name: 'India office', legalEntityId: company, dateFormat: 'DD MMM YYYY', timezone: 'Asia/Kolkata', isActive: true });
  const ownerEmp = (await ok(owner, 'GET', `${T}/tasks/people`)).find((p) => p.me).id;
  await ok(owner, 'PATCH', `${T}/r/employees/${ownerEmp}`, { branchId: india.id });
  assert.deepEqual(await ctx(), { dateFormat: 'DD MMM YYYY', timeFormat: '12h', timezone: 'Asia/Kolkata' }, 'branch overrides; blank fields fall back to the company');
  await ok(owner, 'PATCH', `${T}/r/employees/${ownerEmp}`, { branchId: null });
  await ok(owner, 'PATCH', `${T}/settings/company`, { dateFormat: 'DD/MM/YYYY', timeFormat: '24h' });
});

test('visit materials beyond what the client already holds leave stock on approval (delivery note + movement)', async () => {
  const fix = { lat: 11.5887, lng: 43.1456, accuracy: 10, deviceTimestamp: new Date().toISOString() };
  const before = n((await balance(id.sw))?.qty ?? 0);
  const h0 = (await ok(owner, 'GET', `${T}/clients/${id.client}/history`)).materials.find((m) => m.code === 'SW24');
  const atClient = n(h0.remaining);
  const v = await ok(tech, 'POST', `${T}/visits/check-in`, { clientLocationId: id.location, ...fix });
  await ok(tech, 'POST', `${T}/visits/${v.id}/check-out`, { ...fix, workDescription: 'Extended the network', materials: [{ itemId: id.sw, qty: atClient + 2 }, { itemId: id.inst, qty: 1 }] });
  await ok(tech, 'POST', `${T}/visits/${v.id}/submit`, {}, 200);
  assert.equal(n((await balance(id.sw)).qty), before, 'nothing leaves stock before approval');
  await ok(owner, 'POST', `${T}/visits/${v.id}/approve`, { warehouseId: id.main });
  const detail = await ok(owner, 'GET', `${T}/visits/${v.id}`);
  assert.ok(detail.delivery?.number, 'linked delivery note');
  assert.equal(n((await balance(id.sw)).qty), before - 2, 'only what the client did not already hold');
  const dn = await ok(owner, 'GET', `${T}/deliveries/${detail.delivery.id}`);
  assert.deepEqual(dn.lines.map((l) => [l.itemId, n(l.qty)]), [[id.sw, 2]], 'services are not stock');
  assert.ok((await ok(owner, 'GET', `${T}/deliveries`)).some((d) => d.id === dn.id), 'shown in Deliveries');
  const h1 = (await ok(owner, 'GET', `${T}/clients/${id.client}/history`)).materials.find((m) => m.code === 'SW24');
  assert.equal(n(h1.remaining), 0);
  assert.equal((await ok(owner, 'POST', `${T}/visits/${v.id}/issue-materials`, {}, 200)).delivery, null, 'never issued twice');
});
