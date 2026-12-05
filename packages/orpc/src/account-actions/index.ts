export { registerAccountActionTools } from "./account";
export { registerBulkMailTools } from "./bulk-mail";
export type {
  AccountActionRegistrar,
  AccountActionToolConfig,
  AccountChange,
  ActionResult,
  ConfirmAccountChange,
} from "./contracts";
export {
  mcpMailWorkflowGuide,
  mcpWorkflowGuide,
  workflowGuideUri,
} from "./guide";
export type { TransactionalMailAccess } from "./transactional-access";
export { registerTransactionalMailDeliveryTools } from "./transactional-delivery";
export { registerTransactionalMailSendTool } from "./transactional-send";
export type { SendTransactionalMail } from "./transactional-send";
