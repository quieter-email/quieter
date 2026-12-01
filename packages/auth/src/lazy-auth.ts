export const lazyAuth = <Auth extends object>(
  create: () => Auth,
  readRevision?: () => number
): Auth => {
  let instance: Auth | undefined;
  let revision = -1;
  // Module loading can run outside the request's database scope in Workers.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return new Proxy({} as Auth, {
    get(_target, property): unknown {
      const currentRevision = readRevision?.() ?? 0;
      if (instance === undefined || revision !== currentRevision) {
        instance = create();
        revision = currentRevision;
      }
      return Reflect.get(instance, property);
    },
  });
};
