const resetListeners = new Set<() => void>();

export const registerMailHtmlCacheReset = (reset: () => void) => {
  resetListeners.add(reset);
};

export const clearRegisteredMailHtmlCaches = () => {
  for (const reset of resetListeners) {
    reset();
  }
};
