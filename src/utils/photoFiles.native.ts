import { Directory, File, Paths } from 'expo-file-system';

function ownedFile(key: string) {
  const match = /^(?:([0-9a-f-]{36})\/)?([A-F0-9]{32})$/.exec(key);
  if (!match) throw new Error('Invalid photo key.');
  const directory = new Directory(Paths.document, 'recipe-photos');
  return new File(match[1] ? new Directory(directory, match[1]) : directory, match[2] + '.jpg');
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
