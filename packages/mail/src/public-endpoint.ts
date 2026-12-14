import { z } from "zod";

export const parsePublicHttpsEndpoint = (url: string): string | undefined => {
  const target = URL.parse(url);
  if (
    !target ||
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    target.port ||
    target.hash ||
    !z.hostname().safeParse(target.hostname).success ||
    !/\.[a-z][a-z0-9-]+$/u.test(target.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|lan|home|localdomain|test|invalid|example|arpa|onion|quieter\.email|quieter\.dev)$/u.test(
      target.hostname
    )
  ) {
    return undefined;
  }
  return target.href;
};
