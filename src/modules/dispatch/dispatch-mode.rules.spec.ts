import { DEFAULT_DISPATCH_MODE, parseStoredMode } from './dispatch-mode.rules';

describe('parseStoredMode', () => {
  it.each(['AUTO', 'MANUAL'])('mengenali %s', (mode) => {
    expect(parseStoredMode(mode)).toBe(mode);
  });

  it.each([undefined, null, '', 'auto', 'Manual', 'SEMI', 1, {}, ['MANUAL']])(
    'nilai rusak %j → bawaan AUTO',
    (value) => {
      expect(parseStoredMode(value)).toBe(DEFAULT_DISPATCH_MODE);
    },
  );
});
