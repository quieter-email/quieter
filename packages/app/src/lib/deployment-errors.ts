const assetLoadErrorPattern =
  /^(?:Failed to fetch dynamically imported module:|error loading dynamically imported module:|Importing a module script failed\.?$|Unable to preload CSS for )/iu;

const matchesDeploymentError = (
  error: unknown,
  matches: (candidate: { code?: unknown; message?: unknown }) => boolean
): boolean => {
  let current = error;
  const visited = new Set<unknown>();

  while (
    current !== null &&
    typeof current === "object" &&
    !visited.has(current)
  ) {
    visited.add(current);
    if (matches(current)) {
      return true;
    }
    current = "cause" in current ? current.cause : undefined;
  }

  return false;
};

export const isDeploymentAssetError = (error: unknown) =>
  matchesDeploymentError(
    error,
    ({ message }) =>
      typeof message === "string" && assetLoadErrorPattern.test(message)
  );

export const isDeploymentRetiredError = (error: unknown) =>
  matchesDeploymentError(error, ({ code }) => code === "DEPLOYMENT_RETIRED");
