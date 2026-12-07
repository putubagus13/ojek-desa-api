import { Role } from '@prisma/client';
import {
  DRIVERS_ROOM,
  ORDERS_ROOM,
  OWNER_ROOM,
  ROOM_OF_EVENT,
  roomsOfRole,
} from './realtime.constants';

describe('roomsOfRole', () => {
  it('hanya OWNER yang masuk room pemberitahuan keamanan', () => {
    expect(roomsOfRole(Role.ADMIN)).not.toContain(OWNER_ROOM);
    expect(roomsOfRole(Role.COORDINATOR)).not.toContain(OWNER_ROOM);
  });

  it('OWNER dan ADMIN menerima event order dan driver', () => {
    expect(roomsOfRole(Role.OWNER)).toEqual([ORDERS_ROOM, DRIVERS_ROOM, OWNER_ROOM]);
    expect(roomsOfRole(Role.ADMIN)).toEqual([ORDERS_ROOM, DRIVERS_ROOM]);
  });

  it('COORDINATOR hanya menerima event driver, tidak pernah event order', () => {
    expect(roomsOfRole(Role.COORDINATOR)).toEqual([DRIVERS_ROOM]);
  });

  it('peran yang tidak dikenal tidak mendapat room apa pun', () => {
    expect(roomsOfRole('PENDATANG' as Role)).toEqual([]);
  });
});

describe('ROOM_OF_EVENT', () => {
  it('event yang memuat data customer tidak pernah masuk room yang bisa dibaca COORDINATOR', () => {
    const coordinatorRooms = roomsOfRole(Role.COORDINATOR);
    const visible = Object.entries(ROOM_OF_EVENT)
      .filter(([, room]) => coordinatorRooms.includes(room))
      .map(([event]) => event);

    expect(visible.sort()).toEqual([
      'dispatch.mode_changed',
      'driver.status_changed',
      'driver.updated',
    ]);
  });
});
