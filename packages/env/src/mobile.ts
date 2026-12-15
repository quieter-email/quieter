import { z } from "zod";

import { httpUrl } from "./schema";

export const MOBILE_AUTH_CALLBACK_URL = "com.quieter.mobile://auth/callback";

const mobileOrigin = httpUrl
  .refine((value) => {
    const url = new URL(value);
    return (
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === "" &&
      url.pathname === "/" &&
      (url.protocol === "https:" ||
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    );
  }, "The mobile app requires an HTTPS origin or a loopback development origin.")
  .default("https://quieter.email");

export const getMobileAPIOrigin = (value: string | undefined) =>
  new URL(
    z
      .preprocess((input) => (input === "" ? undefined : input), mobileOrigin)
      .parse(value)
  );
