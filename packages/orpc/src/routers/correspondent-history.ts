import {
  correspondentHistoryInputSchema,
  openCorrespondentSourceSchema,
} from "../correspondent-history/contracts";
import {
  listCorrespondentHistory,
  openCorrespondentSource,
} from "../correspondent-history/service";
import { attachSenderPictures } from "../sender-pictures";
import { protectedProcedure } from "./base";

export const correspondentHistoryRouter = {
  list: protectedProcedure
    .input(correspondentHistoryInputSchema)
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      const page = await listCorrespondentHistory({ context, input });
      if (context.mcpUser === undefined && page.section === "mail") {
        await attachSenderPictures(page.items.map(({ message }) => message));
      }
      return page;
    }),
  openSource: protectedProcedure
    .input(openCorrespondentSourceSchema)
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      const source = await openCorrespondentSource({ context, input });
      if (context.mcpUser === undefined) {
        await attachSenderPictures(source.thread.messages);
      }
      return source;
    }),
};
