import { callbackPath, captureCallback } from './callback';

if (globalThis.window?.location?.pathname === callbackPath) {
  const { location, history } = window;
  const clean = captureCallback(location.href, location.origin + callbackPath);
  history.replaceState(history.state, '', clean);
}
