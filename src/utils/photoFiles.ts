// Web stores the JPEG in the same persistent SQLite file as its recipe.
export const photoFiles = {
  native: false,
  write(_key: string, _base64: string): void { throw new Error('Native storage unavailable.'); },
  uri(_key: string): string | null { return null; },
  remove(_key: string) {},
};
