import { Directory, File, Paths } from 'expo-file-system';

function ownedFile(key: string) {
  if (!/^[A-F0-9]{32}$/.test(key)) throw new Error('Invalid photo key.');
  return new File(new Directory(Paths.document, 'recipe-photos'), key + '.jpg');
}

export const photoFiles = {
  native: true,
  write(key: string, base64: string) {
    const file = ownedFile(key);
    file.create({ intermediates: true });
    file.write(base64, { encoding: 'base64' });
  },
  uri(key: string) {
    const file = ownedFile(key);
    return file.exists ? file.uri : null;
  },
  remove(key: string) {
    const file = ownedFile(key);
    if (file.exists) file.delete();
  },
};
