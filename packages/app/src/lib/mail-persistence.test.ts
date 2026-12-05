import "fake-indexeddb/auto";
import { mailCache } from "@quieter/app/lib/mail-cache";
import { runMailMutation } from "@quieter/app/lib/mail-mutations";
import { persistQueryKeys } from "@quieter/app/lib/mail/inbox-query/query-cache";
import {
  clearQueryPersistence,
  queryPersister,
  setQueryPersistenceUser,
} from "@quieter/app/lib/query-persister";
import { QueryClient } from "@tanstack/react-query";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

describe("mail content persistence", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      localStorage: { length: 0 },
      sessionStorage: { removeItem: vi.fn<(key: string) => void>() },
    });
  });
  afterEach(() => {
    setQueryPersistenceUser(undefined);
    vi.unstubAllGlobals();
  });

  test("keeps the last complete persisted inbox while a progressive prefix has withheld its continuation", async () => {
    const client = new QueryClient();
    setQueryPersistenceUser(crypto.randomUUID(), client);
    const key = ["messages", "mailbox", "inbox", ""];
    client.setQueryData(key, {
      pageParams: [undefined],
      pages: [
        {
          historyId: "old",
          messages: [{ id: "cached" }],
          nextPageToken: "old-2",
        },
      ],
    });
    await queryPersister.persistQueryByKey(key, client);
    client.setQueryData(key, {
      pageParams: [undefined],
      pages: [
        { historyId: "old", messages: [{ id: "fresh" }], refreshing: true },
      ],
    });
    await queryPersister.persistQueryByKey(key, client);
    await expect(
      queryPersister.retrieveQuery(JSON.stringify(key))
    ).resolves.toMatchObject({
      pages: [{ messages: [{ id: "cached" }], nextPageToken: "old-2" }],
    });
    client.clear();
  });

  test("a login after committed logout survives the sender completing", async () => {
    const client = new QueryClient();
    setQueryPersistenceUser("one", client, crypto.randomUUID());
    const key = ["message-thread", 3, "mailbox", "thread"];
    client.setQueryData(key, {
      messages: [{ bodyText: "old private body", id: "message" }],
    });
    await queryPersister.persistQueryByKey(key, client);
    const committed = Promise.withResolvers<null>();
    const resume = Promise.withResolvers<null>();
    const capture = mailCache.captureCleanup.bind(mailCache);
    const cleanup = vi
      .spyOn(mailCache, "captureCleanup")
      .mockImplementation(() => {
        const clear = capture();
        return clear
          ? Object.assign(
              async () => {
                await clear();
                committed.resolve(null);
                await resume.promise;
              },
              { isCurrent: clear.isCurrent }
            )
          : undefined;
      });
    try {
      const logout = clearQueryPersistence();
      await committed.promise;
      const fresh = new QueryClient();
      const session = crypto.randomUUID();
      setQueryPersistenceUser("one", fresh, session);
      fresh.setQueryData(key, {
        messages: [{ bodyText: "fresh private body", id: "message" }],
      });
      await queryPersister.persistQueryByKey(key, fresh);
      resume.resolve(null);
      await logout;
      await expect(
        queryPersister.retrieveQuery(JSON.stringify(key))
      ).resolves.toMatchObject({
        messages: [{ bodyText: "fresh private body" }],
      });
      expect(client.getQueryData(key)).toBeUndefined();
      const reload = new QueryClient();
      setQueryPersistenceUser("one", reload, session);
      await expect(
        queryPersister.retrieveQuery(JSON.stringify(key))
      ).resolves.toMatchObject({
        messages: [{ bodyText: "fresh private body" }],
      });
    } finally {
      resume.resolve(null);
      cleanup.mockRestore();
    }
  });

  test("persists a completed mutation after the last in-flight mutation fails", async () => {
    const client = new QueryClient();
    setQueryPersistenceUser(crypto.randomUUID(), client);
    const key = ["messages", "mailbox", "inbox", ""];
    const before = {
      pageParams: [null],
      pages: [{ messages: [{ id: "message", isUnread: true }] }],
    };
    const after = {
      pageParams: [null],
      pages: [{ messages: [{ id: "message", isUnread: false }] }],
    };
    client.setQueryData(key, before);
    await persistQueryKeys(client, [key]);
    const first = runMailMutation(client, {
      apply: () => {
        client.setQueryData(key, after);
      },
      execute: async () =>
        await Promise.resolve(() => {
          client.setQueryData(key, after);
        }),
      mailboxId: "mailbox",
      targets: ["first"],
    });
    const deferred = Promise.withResolvers<() => void>();
    const last = runMailMutation(client, {
      apply: () => {},
      execute: async () => await deferred.promise,
      mailboxId: "mailbox",
      targets: ["last"],
    });
    const outcome = last.catch(() => {});
    await first;
    await persistQueryKeys(client, [key]);
    const hash = JSON.stringify(key);
    await expect(queryPersister.retrieveQuery(hash)).resolves.toStrictEqual(
      before
    );
    deferred.reject(new Error("rejected"));
    await outcome;
    await vi.waitFor(async () => {
      await expect(queryPersister.retrieveQuery(hash)).resolves.toStrictEqual(
        after
      );
    });
    client.clear();
  });
});
