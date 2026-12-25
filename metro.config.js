const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Enable WebAssembly support for SQLite
config.resolver.assetExts.push('wasm');

// Enable SharedArrayBuffer for SQLite
config.server.enhanceMiddleware = (middleware) => {
  return (req, res, next) => {
    res.setHeader(
      'Cross-Origin-Embedder-Policy',
      'credentialless'
    );
    res.setHeader(
      'Cross-Origin-Opener-Policy',
      'same-origin'
    );
    middleware(req, res, next);
  };
};

module.exports = config;