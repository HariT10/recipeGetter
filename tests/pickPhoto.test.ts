import { expect, jest, test } from '@jest/globals';
import * as Picker from 'expo-image-picker';

import { pickPhoto } from '@/utils/pickPhoto';

const mockResize = jest.fn();
const mockSave = jest.fn(async (_options: object) => ({ base64: '/9j/AA==' }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: () => ({
    resize: mockResize, renderAsync: async () => ({ saveAsync: mockSave }),
  }) },
}));

test('denied camera access offers a library alternative without launching the camera', async () => {
  jest.mocked(Picker.requestCameraPermissionsAsync).mockResolvedValueOnce({ granted: false } as Picker.CameraPermissionResponse);
  expect((await pickPhoto(true)).error).toContain('Camera access');
  expect(Picker.launchCameraAsync).not.toHaveBeenCalled();
});

test('cancelling the library leaves the current image untouched', async () => {
  jest.mocked(Picker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: true, assets: null });
  expect(await pickPhoto(false)).toEqual({});
  expect(mockSave).not.toHaveBeenCalled();
});

test('a portrait selection limits height only and returns compressed JPEG data', async () => {
  jest.mocked(Picker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false, assets: [{ uri: 'file:///selected.jpg', width: 1000, height: 2000 }],
  });
  expect(await pickPhoto(false)).toEqual({ data: '/9j/AA==' });
  expect(mockResize).toHaveBeenCalledWith({ height: 1280 });
  expect(mockSave).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.76, base64: true });
});
