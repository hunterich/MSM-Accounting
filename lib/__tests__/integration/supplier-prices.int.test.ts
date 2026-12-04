import { NextRequest } from 'next/server';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { GET as history, POST as create } from '../../../src/app/api/v1/supplier-prices/route';
import { PUT as correct } from '../../../src/app/api/v1/supplier-prices/[id]/route';
import { GET as forOrder } from '../../../src/app/api/v1/supplier-prices/for-order/route';
import { GET as priceItems } from '../../../src/app/api/v1/supplier-prices/items/route';
import { prisma as routePrisma } from '../../prisma';
import { cleanupOrg, createItem, createTestOrg, createVendor, disconnect, prisma } from './harness';

const orgs: string[] = [];
const users: string[] = [];

afterEach(async () => {
  for (const id of orgs.splice(0)) await cleanupOrg(id);
  if (users.length) await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
});

afterAll(async () => {
  await Promise.all([disconnect(), routePrisma.$disconnect()]);
});

async function setup() {
  const { orgId } = await createTestOrg();
  orgs.push(orgId);
  const [vendorId, itemId, user] = await Promise.all([
    createVendor(orgId),
    createItem(orgId),
    prisma.user.create({ data: { email: `${orgId}@supplier-prices.test`, fullName: 'Supplier Prices QA' } }),
  ]);
  users.push(user.id);
  const request = (path = '', method = 'GET', body?: object) => new NextRequest(`http://localhost/api/v1/supplier-prices${path}`, {
    method,
    headers: { 'x-org-id': orgId, 'x-user-id': user.id, 'x-role-type': 'ADMIN' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { orgId, vendorId, itemId, request };
}

describe('supplier prices', () => {
  it('uses the most recent revision effective on the PO date for its supplier and unit', async () => {
    const { orgId, vendorId, itemId, request } = await setup();
    const otherVendor = await createVendor(orgId);
    const add = (effectiveDate: string, price: string, supplier = vendorId) => create(request('', 'POST', {
      vendorId: supplier, itemId, effectiveDate, price,
    }), undefined);
    const lookup = async (date: string) => (await forOrder(request(`/for-order?vendorId=${vendorId}&date=${date}`), undefined)).json();

    expect((await add('2026-11-01', '1000.25')).status).toBe(201);
    const duplicate = await add('2026-11-01', '1');
    expect(duplicate.status).toBe(409);
    const future = await add('2026-12-01', '1200');
    expect(future.status).toBe(201);
    const { id: futureId } = await future.json();
    expect((await add('2026-11-30', '9000', otherVendor)).status).toBe(201);

    expect(await lookup('2026-10-31')).toEqual([]);
    expect(await lookup('2026-11-30')).toEqual([{ itemId, unit: 'PCS', price: 1000.25 }]);
    expect(await lookup('2026-12-01')).toEqual([{ itemId, unit: 'PCS', price: 1200 }]);

    await prisma.item.update({ where: { id: itemId }, data: { unit: 'Box' } });
    expect((await add('2026-12-01', '0')).status).toBe(201);
    expect(await lookup('2026-12-01')).toEqual([
      { itemId, unit: 'BOX', price: 0 }, { itemId, unit: 'PCS', price: 1200 },
    ]);

    const saved = await correct(request(`/${futureId}`, 'PUT', { price: '1250', notes: 'Corrected quote' }), {
      params: Promise.resolve({ id: futureId }),
    });
    expect(saved.status).toBe(200);
    const list = await history(request(`?vendorId=${vendorId}&effectiveDate=2026-12-01`), undefined);
    expect(await list.json()).toMatchObject({ total: 2, data: expect.arrayContaining([
      expect.objectContaining({ id: futureId, effectiveDate: '2026-12-01', price: '1250', notes: 'Corrected quote' }),
    ]) });
    expect(await prisma.auditLog.count({ where: { organizationId: orgId, entityType: 'SupplierPrice', entityId: futureId } })).toBe(2);
  });

  it('rejects invalid dates and foreign supplier or item IDs and scopes lookups and corrections to the company', async () => {
    const a = await setup();
    const b = await setup();
    const items = await priceItems(a.request('/items'), undefined);
    expect(await items.json()).toEqual([{ id: a.itemId, name: 'Test Product', sku: expect.any(String), unit: 'PCS' }]);
    const price = { vendorId: a.vendorId, itemId: a.itemId, effectiveDate: '2026-11-01', price: '1000' };
    const invalid = await create(a.request('', 'POST', { ...price, effectiveDate: '2026-02-30' }), undefined);
    expect(invalid.status).toBe(400);
    const created = await create(a.request('', 'POST', price), undefined);
    expect(created.status).toBe(201);
    const { id } = await created.json();
    for (const input of [{ ...price, vendorId: b.vendorId }, { ...price, itemId: b.itemId }]) {
      expect((await create(a.request('', 'POST', input), undefined)).status).toBe(404);
    }
    const result = await forOrder(b.request(`/for-order?vendorId=${a.vendorId}&date=2026-11-01`), undefined);
    expect(await result.json()).toEqual([]);
    const forbidden = await correct(b.request(`/${id}`, 'PUT', { price: '500' }), { params: Promise.resolve({ id }) });
    expect(forbidden.status).toBe(404);
  });
});
