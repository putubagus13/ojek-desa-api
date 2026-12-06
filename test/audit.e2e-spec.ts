import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { FAKE_USER_HEADER, createTestApp, httpServer } from './helpers/create-test-app';
import { resetDatabase } from './helpers/reset-database';

describe('Audit log (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  const asUser = (req: request.Test): request.Test => req.set(FAKE_USER_HEADER, 'user-1');

  it('mencatat aksi tulis ke database dengan action, entity, entityId, user, dan ip', async () => {
    await asUser(request(httpServer(app)).post('/api/v1/probe'))
      .send({ name: 'Budi' })
      .expect(201);

    const rows = await prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: 'user-1',
      action: 'probe.create',
      entity: 'Probe',
      entityId: 'probe-1',
      elevated: false,
    });
    expect(rows[0]?.ip).toBeTruthy();
    expect(rows[0]?.createdAt).toBeInstanceOf(Date);
  });

  it('menyensor password pada body, dan tidak ada rahasia di seluruh baris', async () => {
    await asUser(request(httpServer(app)).post('/api/v1/probe'))
      .send({ name: 'Budi', password: 'sandi-rahasia-123' })
      .expect(201);

    const [row] = await prisma.auditLog.findMany();
    expect(row?.data).toEqual({ body: { name: 'Budi', password: '[REDACTED]' } });
    expect(JSON.stringify(row)).not.toContain('sandi-rahasia-123');
  });

  it('menyimpan snapshot "sebelum" dari AuditContext dengan field sensitif tersensor', async () => {
    await asUser(request(httpServer(app)).patch('/api/v1/probe/p-7'))
      .send({ name: 'Baru' })
      .expect(200);

    const [row] = await prisma.auditLog.findMany();
    expect(row).toMatchObject({ action: 'probe.update', entityId: 'p-7' });
    expect(row?.data).toEqual({
      body: { name: 'Baru' },
      before: { name: 'nama-lama', password: '[REDACTED]' },
    });
  });

  it('endpoint tanpa @Audit() tetap tercatat dengan nama rute', async () => {
    await asUser(request(httpServer(app)).post('/api/v1/probe/p-3/action')).expect(201);

    const [row] = await prisma.auditLog.findMany();
    expect(row).toMatchObject({
      action: 'POST /api/v1/probe/:id/action',
      entity: 'probe',
      entityId: 'p-3',
    });
  });

  it('tidak mencatat GET', async () => {
    await asUser(request(httpServer(app)).get('/api/v1/probe')).expect(200);

    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('tidak mencatat permintaan tanpa user login', async () => {
    await request(httpServer(app)).post('/api/v1/probe').send({ name: 'Budi' }).expect(201);

    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('tidak mencatat aksi yang gagal (409), dan error tetap seragam', async () => {
    const res = await asUser(request(httpServer(app)).post('/api/v1/probe/boom')).expect(409);

    expect(res.body).toEqual({ error: { code: 'PROBE_CONFLICT', message: 'Bentrok' } });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('tidak mencatat aksi yang ditolak validasi (400)', async () => {
    await asUser(request(httpServer(app)).post('/api/v1/probe'))
      .send({ name: 'ab' })
      .expect(400);

    expect(await prisma.auditLog.count()).toBe(0);
  });
});
