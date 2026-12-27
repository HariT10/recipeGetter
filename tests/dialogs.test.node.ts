import { afterEach, expect, jest, test } from '@jest/globals';

import { showAlert } from '@/utils/dialogs';

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
});

test.each([false, true])('web runs the destructive action only on confirmation (%s)', accepted => {
  const confirm = jest.fn<(message: string) => boolean>().mockReturnValue(accepted);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { confirm } });
  const remove = jest.fn();
  showAlert('Remove staple?', 'Keep the inventory entry.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: remove },
  ]);
  expect(confirm).toHaveBeenCalledWith('Remove staple?\n\nKeep the inventory entry.');
  expect(remove).toHaveBeenCalledTimes(accepted ? 1 : 0);
});

test('web displays the reason a change is blocked', () => {
  const alert = jest.fn();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { alert } });
  showAlert('Category in use', 'Move the recipe first.');
  expect(alert).toHaveBeenCalledWith('Category in use\n\nMove the recipe first.');
});
