export function authConfig(url?: string, key?: string) {
  // Only accept publishable keys. Legacy JWTs and secret keys are never client credentials.
  if (!url || !key || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return null;
  try {
    const project = new URL(url);
    if (project.protocol !== 'https:' || project.username || project.password ||
        project.pathname !== '/' || project.search || project.hash) return null;
    return { url: project.origin, key };
  } catch {
    return null;
  }
}
