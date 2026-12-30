import { limitRequestBody, readLimitedJsonRequest } from "@quieter/env/http";
import { describe, expect, test, vi } from "vite-plus/test";

const post = (body: string) =>
  new Request("https://example.test/api/auth/sign-in", {
    body,
    headers: { "content-type": "application/json", cookie: "a=b" },
    method: "POST",
  });

describe("limited JSON requests", () => {
  test("releases the reader when the request stream fails", async () => {
    const failure = new Error("Connection interrupted");
    const init = {
      body: new ReadableStream({
        start(controller) {
          controller.error(failure);
        },
      }),
      duplex: "half",
      method: "POST",
    };
    const request = new Request("https://example.test/api/send", init);
    await expect(readLimitedJsonRequest(request, 1000)).rejects.toBe(failure);
    expect(request.body?.locked).toBeFalsy();
  });

  test("decodes UTF-8 characters split across chunks at the byte limit", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ message: "é" }));
    const init = {
      body: new ReadableStream({
        start(controller) {
          for (const byte of bytes) {
            controller.enqueue(new Uint8Array([byte]));
          }
          controller.close();
        },
      }),
      duplex: "half",
      method: "POST",
    };
    const request = new Request("https://example.test/api/chat", init);

    await expect(
      readLimitedJsonRequest(request, bytes.length)
    ).resolves.toStrictEqual({ message: "é" });
  });

  test("enforces actual bytes despite a smaller Content-Length", async () => {
    const cancel = vi.fn<() => void>();
    const init = {
      body: new ReadableStream({
        cancel,
        start(controller) {
          controller.enqueue(new Uint8Array(6));
          controller.enqueue(new Uint8Array(6));
        },
      }),
      duplex: "half",
      headers: { "content-length": "1" },
      method: "POST",
    };
    const request = new Request("https://example.test/api/chat", init);

    await expect(readLimitedJsonRequest(request, 10)).rejects.toMatchObject({
      status: 413,
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(request.body?.locked).toBeFalsy();
  });

  test("passes a small request on unchanged and refuses a large one", async () => {
    const limited = await limitRequestBody(post("éé"), 4);
    expect(limited.method).toBe("POST");
    expect(limited.headers.get("cookie")).toBe("a=b");
    await expect(limited.text()).resolves.toBe("éé");
    await expect(limitRequestBody(post("ééé"), 4)).rejects.toMatchObject({
      status: 413,
    });
  });

  test("rejects invalid UTF-8 and missing bodies", async () => {
    await expect(
      readLimitedJsonRequest(
        new Request("https://example.test/api/chat", {
          body: new Uint8Array([34, 0xc3, 34]),
          method: "POST",
        }),
        1000
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      readLimitedJsonRequest(
        new Request("https://example.test/api/chat", {
          method: "POST",
        }),
        1000
      )
    ).rejects.toMatchObject({ status: 400 });
  });
});
