import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { Socket, io } from 'socket.io-client';

export interface Received {
  name: string;
  payload: unknown;
}

export interface Listener {
  socket: Socket;
  events: Received[];
  /** Menunggu sampai jumlah event yang diterima mencapai `count`; gagal bila tidak datang. */
  waitForCount(count: number): Promise<void>;
  /** Menunggu sampai ada event yang memenuhi `predicate`. */
  waitUntil(predicate: (event: Received) => boolean): Promise<void>;
  names(): string[];
}

const POLL_MS = 20;
const WAIT_MS = 3_000;

/** Membuat aplikasi mendengarkan di port acak dan mengembalikan alamat dasarnya. */
export async function listenOnRandomPort(app: INestApplication): Promise<string> {
  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer() as Server;
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

const newSocket = (baseUrl: string, token: string | undefined): Socket =>
  io(`${baseUrl}/realtime`, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });

/** Tersambung dan siap menerima; mencatat semua event berurutan. */
export function connectListener(baseUrl: string, token: string): Promise<Listener> {
  const socket = newSocket(baseUrl, token);
  const events: Received[] = [];
  socket.onAny((name: string, payload: unknown) => events.push({ name, payload }));

  const waitForCount = async (count: number): Promise<void> => {
    const deadline = Date.now() + WAIT_MS;
    while (events.length < count) {
      if (Date.now() > deadline) {
        throw new Error(
          `Hanya ${events.length} dari ${count} event: ${JSON.stringify(events.map((e) => e.name))}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };

  const waitUntil = async (predicate: (event: Received) => boolean): Promise<void> => {
    const deadline = Date.now() + WAIT_MS;
    while (!events.some(predicate)) {
      if (Date.now() > deadline)
        throw new Error(
          `Event yang ditunggu tidak datang: ${JSON.stringify(events.map((e) => e.name))}`,
        );
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };

  return new Promise((resolve, reject) => {
    socket.once('connect', () =>
      resolve({ socket, events, waitForCount, waitUntil, names: () => events.map((e) => e.name) }),
    );
    socket.once('connect_error', (error) => reject(error));
  });
}

/** Mencoba tersambung dan mengembalikan kode penolakan dari server. */
export function connectRejectedWith(baseUrl: string, token: string | undefined): Promise<string> {
  const socket = newSocket(baseUrl, token);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => reject(new Error('Koneksi seharusnya ditolak')));
    socket.once('connect_error', (error: Error & { data?: { code?: string } }) => {
      socket.close();
      resolve(error.data?.code ?? error.message);
    });
  });
}

/**
 * Urutan nama event yang diterima sampai sebuah order "probe" (dibuat sekarang) muncul. Event
 * dikirim berurutan, jadi apa pun yang seharusnya sudah terkirim pasti ada sebelum probe, dan
 * event yang keliru tidak lolos hanya karena belum sempat tiba saat assertion berjalan.
 */
export async function eventsUntilProbe(
  listener: Listener,
  createProbe: () => Promise<{ id: string }>,
): Promise<string[]> {
  const probe = await createProbe();
  const isProbe = (event: Received): boolean =>
    event.name === 'order.created' && (event.payload as { id?: string }).id === probe.id;
  await listener.waitUntil(isProbe);
  return listener.events.slice(0, listener.events.findIndex(isProbe)).map((event) => event.name);
}
