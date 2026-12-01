export type BridgeCommandAction =
  | "cancel"
  | "hub"
  | "status"
  | "notes"
  | "inspect"
  | "interrupt"
  | "commands";

export interface BridgeCommandActionView {
  command: BridgeCommandAction;
  style?: "default" | "primary";
}
