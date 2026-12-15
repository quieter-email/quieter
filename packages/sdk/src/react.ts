import { render } from "@react-email/render";
import type { ReactElement } from "react";

import { Quieter as QuieterClient } from "./index";
import type {
  QuieterSendInput as CoreSendInput,
  QuieterSendOptions,
  QuieterSendResult,
} from "./index";

export { QuieterApiError, QuieterTransportError } from "./index";
export type {
  QuieterAddress,
  QuieterAgentInbox,
  QuieterAgentMessage,
  QuieterAgentMessageSummary,
  QuieterAttachment,
  QuieterDeliveryEvent,
  QuieterDeliveryStatus,
  QuieterFetch,
  QuieterHeader,
  QuieterListSuppressionsOptions,
  QuieterMessageDelivery,
  QuieterOptions,
  QuieterOtpToken,
  QuieterRecipientSuppression,
  QuieterRequestOptions,
  QuieterSendBaseInput,
  QuieterSendOptions,
  QuieterSendOperation,
  QuieterSendResult,
  QuieterSuppressionPage,
  QuieterSuppressionPageOptions,
  QuieterTag,
  QuieterWaitForMessageOptions,
} from "./index";
export type QuieterSendInput =
  | CoreSendInput
  | (Omit<CoreSendInput, "html"> & { html?: never; react: ReactElement });

export class Quieter extends QuieterClient {
  override async send(
    input: QuieterSendInput,
    options: QuieterSendOptions = {}
  ): Promise<QuieterSendResult> {
    if (!("react" in input)) {
      return await super.send(input, options);
    }
    const { react, ...message } = input;
    return await super.send({ ...message, html: await render(react) }, options);
  }
}
