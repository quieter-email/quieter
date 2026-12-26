import {
  mailCommandReceipt,
  mailPlacementOperation,
  personalGmailReconciliation as reconciliation,
} from "@quieter/database/schema";
import { sql } from "drizzle-orm";

const placementReceiptDigest = sql<string>`encode(
  sha256(
    convert_to(
      jsonb_build_object(
        'actorUserId', ${mailPlacementOperation.actorUserId},
        'code', ${mailPlacementOperation.code},
        'createdAt', to_char(timezone('UTC', ${mailPlacementOperation.createdAt}), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'id', ${mailPlacementOperation.id},
        'message', ${mailPlacementOperation.message},
        'messageIds', ${mailPlacementOperation.messageIds},
        'placement', ${mailPlacementOperation.placement},
        'requestHash', ${mailPlacementOperation.requestHash},
        'requestId', ${mailPlacementOperation.requestId},
        'requestedMessageIds', ${mailPlacementOperation.requestedMessageIds},
        'sequence', ${mailPlacementOperation.sequence},
        'status', ${mailPlacementOperation.status},
        'threadId', ${mailPlacementOperation.threadId},
        'updatedAt', to_char(timezone('UTC', ${mailPlacementOperation.updatedAt}), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      )::text,
      'UTF8'
    )
  ),
  'hex'
)`;

const placementReceiptOperationId = sql<string>`${mailPlacementOperation.id} || ':' || ${placementReceiptDigest}`;

const placementReceiptUpdatedAt = sql`timezone('UTC', ${mailPlacementOperation.updatedAt})`;

const commandReceiptKey = sql<string>`encode(
  sha256(
    convert_to(
      jsonb_build_array(
        ${mailCommandReceipt.actorUserId},
        ${mailCommandReceipt.requestId}
      )::text,
      'UTF8'
    )
  ),
  'hex'
)`;

export const reconciledCommandExists = sql`exists (
  select 1 from ${reconciliation}
  where ${reconciliation.mailboxId} = ${mailCommandReceipt.mailboxId}
    and ${reconciliation.kind} = 'command'
    and starts_with(${reconciliation.operationId}, ${commandReceiptKey} || ':')
)`;

export const reconciledPlacementExists = sql`exists (
  select 1 from ${reconciliation}
  where ${reconciliation.mailboxId} = ${mailPlacementOperation.mailboxId}
    and ${reconciliation.kind} = 'placement'
    and (
      ${reconciliation.operationId} = ${mailPlacementOperation.id}
      or starts_with(${reconciliation.operationId}, ${mailPlacementOperation.id} || ':')
    )
)`;

export const unreviewedReceipt = sql`not exists (
      select 1 from ${reconciliation}
      where ${reconciliation.mailboxId} = ${mailPlacementOperation.mailboxId}
        and ${reconciliation.kind} = 'placement'
        and ${reconciliation.operationId} = ${placementReceiptOperationId}
        and ${reconciliation.receiptUpdatedAt} = ${placementReceiptUpdatedAt}
    )`;
