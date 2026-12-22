export const releaseIndexBytes = 128 * 1024;
export const maxReleaseBytes = 300_000_000;
export const releaseArchiveKey = (buildId: string) => `v1/${buildId}.bin`;

const assetTypes = new Map([
  ["avif", "image/avif"],
  ["css", "text/css; charset=utf-8"],
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["js", "text/javascript; charset=utf-8"],
  ["mjs", "text/javascript; charset=utf-8"],
  ["png", "image/png"],
  ["svg", "image/svg+xml"],
  ["ttf", "font/ttf"],
  ["wasm", "application/wasm"],
  ["webp", "image/webp"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
]);

export const releaseAssetType = (name: string) => {
  const extension = /^[\w.-]+-[\w-]{8}\.(?<extension>[a-z0-9]+)$/u.exec(name)
    ?.groups?.extension;
  return extension && assetTypes.get(extension);
};
