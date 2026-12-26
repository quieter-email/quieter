// @vitest-environment jsdom
import { GmailLiveNotice } from "@quieter/app/features/mailbox/components/gmail-live-notice";
import { configureAppOrpcClient, rpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

type Status = RouterOutputs["mail"]["gmailLive"];

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const elsewhere: Status = {
  canMove: true,
  finishingBy: null,
  here: "production",
  holder: "staging",
  kind: "movable",
};

const wait = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe(GmailLiveNotice, () => {
  const originalClient = rpc;
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    configureAppOrpcClient(originalClient);
    vi.useRealTimers();
  });

  const mount = async (visible: boolean, status: Status) => {
    const readStatus = vi.fn<() => Promise<Status>>().mockResolvedValue(status);
    const access = vi
      .fn<() => Promise<{ allowed: boolean; gmailLiveVisible: boolean }>>()
      .mockResolvedValue({ allowed: visible, gmailLiveVisible: visible });
    configureAppOrpcClient({
      ...originalClient,
      mail: {
        ...originalClient.mail,
        gmailLive: readStatus,
        moveGmailLive: originalClient.mail.moveGmailLive,
      },
      operations: { ...originalClient.operations, access },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const syncList = vi.fn<() => Promise<string>>().mockResolvedValue("rows");
    const queryKey = ["messages", "mailbox", "inbox", "", "live-sync"];
    const observer = new QueryObserver(client, {
      queryFn: syncList,
      queryKey,
      staleTime: Infinity,
    });
    cleanups.push(observer.subscribe(() => {}));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <GmailLiveNotice
            emailAddress="owner@example.invalid"
            mailboxId="mailbox"
          />
        </QueryClientProvider>
      );
      await vi.advanceTimersByTimeAsync(100);
    });
    cleanups.push(() => {
      act(() => {
        root.unmount();
      });
      client.clear();
    });
    syncList.mockClear();
    return { access, client, container, queryKey, readStatus, syncList };
  };

  test("never reads the status for an account without access", async () => {
    const view = await mount(false, elsewhere);
    await wait(120_000);
    expect(view.access).toHaveBeenCalledOnce();
    expect(view.readStatus).not.toHaveBeenCalled();
    expect(view.syncList).not.toHaveBeenCalled();
    expect(view.container.childElementCount).toBe(0);
  });

  test("leaves the list to live sync while this site is active", async () => {
    const view = await mount(true, { ...elsewhere, holder: "production" });
    await wait(120_000);
    window.dispatchEvent(new Event("focus"));
    await wait(100);
    expect(view.readStatus.mock.calls.length).toBeGreaterThan(1);
    expect(view.syncList).not.toHaveBeenCalled();
    expect(view.container.childElementCount).toBe(0);
  });

  test("explains production-only updates without offering a switch", async () => {
    const view = await mount(true, { kind: "production-only" });
    await wait(100);
    expect(view.container.querySelector("output")?.textContent).toContain(
      "production"
    );
    expect(view.container.querySelector("button")).toBeNull();
  });

  test.each<Status>([elsewhere, { kind: "production-only" }])(
    "refreshes an inactive list after a minute and on focus: $kind",
    async (status) => {
      const view = await mount(true, status);
      await wait(50_000);
      expect(view.syncList).not.toHaveBeenCalled();

      // Another sync just ran, so the next refresh waits a full minute.
      view.client.setQueryData(view.queryKey, "newer rows");
      await wait(50_000);
      window.dispatchEvent(new Event("focus"));
      await wait(100);
      expect(view.syncList).toHaveBeenCalledOnce();
      window.dispatchEvent(new Event("focus"));
      await wait(100);
      expect(view.syncList).toHaveBeenCalledOnce();

      await wait(70_000);
      expect(view.syncList).toHaveBeenCalledTimes(2);
    }
  );
});
