import type { ParsedCallbackData } from "../telegram/ui.js";
import type { ReasoningEffort, RuntimeStatusField, UiLanguage } from "../types.js";

export interface BridgeCallbackRouterHandlers {
  answer(text?: string): Promise<void>;
  openCommandPanel(): Promise<void>;
  sendHelpFromPanel(): Promise<void>;
  runCommandFromPanel(command: string): Promise<void>;
  openCommandPanelEditor(): Promise<void>;
  handleCommandPanelEditPage(token: string, page: number): Promise<void>;
  handleCommandPanelEditToggle(token: string, command: string): Promise<void>;
  handleCommandPanelEditSave(token: string): Promise<void>;
  handleCommandPanelEditReset(token: string): Promise<void>;
  handleCommandPanelEditClose(token: string): Promise<void>;
  handleProjectPick(projectKey: string): Promise<void>;
  handleScanMore(): Promise<void>;
  openBrowseRootPicker(): Promise<void>;
  handleBrowseRootPick(rootIndex: number): Promise<void>;
  backFromBrowseRootPicker(): Promise<void>;
  enterManualPathMode(): Promise<void>;
  returnToProjectPicker(): Promise<void>;
  confirmManualProject(projectKey: string): Promise<void>;
  handleBrowseAction(parsed: Extract<
    ParsedCallbackData,
    | { kind: "browse_open" }
    | { kind: "browse_page" }
    | { kind: "browse_up" }
    | { kind: "browse_root" }
    | { kind: "browse_refresh" }
    | { kind: "browse_back" }
    | { kind: "browse_close" }
    | { kind: "browse_use_current_dir" }
    | { kind: "browse_use_current_dir_confirm" }
    | { kind: "browse_use_current_dir_cancel" }
  >): Promise<void>;
  beginSessionRename(sessionId: string): Promise<void>;
  beginProjectRename(sessionId: string): Promise<void>;
  clearProjectAlias(sessionId: string): Promise<void>;
  handleResumePick(includeAll: boolean, page: number, itemIndex: number): Promise<void>;
  handleResumePage(includeAll: boolean, page: number): Promise<void>;
  closeResumeList(): Promise<void>;
  handleModelDefault(sessionId: string): Promise<void>;
  handleModelClose(sessionId: string): Promise<void>;
  handleModelPage(sessionId: string, page: number): Promise<void>;
  handleModelPick(sessionId: string, modelIndex: number): Promise<void>;
  handleModelEffort(sessionId: string, modelIndex: number, effort: ReasoningEffort | null): Promise<void>;
  toggleStatusCardSection(sessionId: string, expanded: boolean, section: "plan" | "agents"): Promise<void>;
  handleStatusCardInspect(sessionId: string): Promise<void>;
  handleStatusCardInterrupt(sessionId: string): Promise<void>;
  renderPersistedFinalAnswer(answerId: string, mode: { expanded: boolean; page?: number }): Promise<void>;
  renderPersistedPlanResult(answerId: string, mode: { expanded: boolean; page?: number }): Promise<void>;
  renderRecentOutputEntry(answerId: string, mode: { expanded: boolean; page?: number }): Promise<void>;
  handleResultSendAction(answerId: string, kind: "file" | "image"): Promise<void>;
  handleRuntimePreferencesPage(token: string, page: number): Promise<void>;
  handleRuntimePreferencesToggle(token: string, field: RuntimeStatusField): Promise<void>;
  handleRuntimePreferencesSave(token: string): Promise<void>;
  handleRuntimePreferencesReset(token: string): Promise<void>;
  handleRuntimePreferencesClose(token: string): Promise<void>;
  handleLanguageSet(language: UiLanguage): Promise<void>;
  handleLanguageClose(): Promise<void>;
  handleInspectView(sessionId: string, options: { collapsed: boolean; page: number }): Promise<void>;
  handleInspectClose(sessionId: string): Promise<void>;
  handleNotesPage(sessionId: string, page: number): Promise<void>;
  handleNotesClose(sessionId: string): Promise<void>;
  handlePlanImplement(answerId: string): Promise<void>;
  handleRollbackList(sessionId: string, page: number): Promise<void>;
  handleRollbackPick(sessionId: string, page: number, targetIndex: number): Promise<void>;
  handleRollbackConfirm(sessionId: string, targetIndex: number): Promise<void>;
  handleRollbackClose(sessionId: string): Promise<void>;
  handleInteractionDecision(parsed: Extract<ParsedCallbackData, { kind: "interaction_decision" }>): Promise<void>;
  handleInteractionQuestion(parsed: Extract<ParsedCallbackData, { kind: "interaction_question" }>): Promise<void>;
  handleInteractionText(parsed: Extract<ParsedCallbackData, { kind: "interaction_text" }>): Promise<void>;
  handleInteractionCancel(interactionId: string): Promise<void>;
  handleInteractionAnswerToggle(interactionId: string, expanded: boolean): Promise<void>;
  handleHubSelect(token: string, version: number, slot: number): Promise<void>;
}

export async function routeBridgeCallback(
  parsed: ParsedCallbackData,
  handlers: BridgeCallbackRouterHandlers
): Promise<void> {
  switch (parsed.kind) {
    case "commands_open":
      await handlers.openCommandPanel();
      return;
    case "commands_help":
      await handlers.sendHelpFromPanel();
      return;
    case "commands_run":
      await handlers.runCommandFromPanel(parsed.command);
      return;
    case "commands_edit_open":
      await handlers.openCommandPanelEditor();
      return;
    case "commands_edit_page":
      await handlers.handleCommandPanelEditPage(parsed.token, parsed.page);
      return;
    case "commands_edit_toggle":
      await handlers.handleCommandPanelEditToggle(parsed.token, parsed.command);
      return;
    case "commands_edit_save":
      await handlers.handleCommandPanelEditSave(parsed.token);
      return;
    case "commands_edit_reset":
      await handlers.handleCommandPanelEditReset(parsed.token);
      return;
    case "commands_edit_close":
      await handlers.handleCommandPanelEditClose(parsed.token);
      return;
    case "pick":
      await handlers.answer();
      await handlers.handleProjectPick(parsed.projectKey);
      return;
    case "scan_more":
      await handlers.answer();
      await handlers.handleScanMore();
      return;
    case "new_browse_open":
      await handlers.answer();
      await handlers.openBrowseRootPicker();
      return;
    case "new_browse_root":
      await handlers.answer();
      await handlers.handleBrowseRootPick(parsed.rootIndex);
      return;
    case "new_browse_back":
      await handlers.answer();
      await handlers.backFromBrowseRootPicker();
      return;
    case "path_manual":
      await handlers.answer();
      await handlers.enterManualPathMode();
      return;
    case "path_back":
      await handlers.answer();
      await handlers.returnToProjectPicker();
      return;
    case "path_confirm":
      await handlers.answer();
      await handlers.confirmManualProject(parsed.projectKey);
      return;
    case "browse_open":
    case "browse_page":
    case "browse_up":
    case "browse_root":
    case "browse_refresh":
    case "browse_back":
    case "browse_close":
    case "browse_use_current_dir":
    case "browse_use_current_dir_confirm":
    case "browse_use_current_dir_cancel":
      await handlers.handleBrowseAction(parsed);
      return;
    case "rename_session":
      await handlers.answer();
      await handlers.beginSessionRename(parsed.sessionId);
      return;
    case "rename_project":
      await handlers.answer();
      await handlers.beginProjectRename(parsed.sessionId);
      return;
    case "rename_project_clear":
      await handlers.answer();
      await handlers.clearProjectAlias(parsed.sessionId);
      return;
    case "resume_pick":
      await handlers.answer();
      await handlers.handleResumePick(parsed.includeAll, parsed.page, parsed.itemIndex);
      return;
    case "resume_page":
      await handlers.answer();
      await handlers.handleResumePage(parsed.includeAll, parsed.page);
      return;
    case "resume_close":
      await handlers.answer();
      await handlers.closeResumeList();
      return;
    case "model_default":
      await handlers.handleModelDefault(parsed.sessionId);
      return;
    case "model_close":
      await handlers.handleModelClose(parsed.sessionId);
      return;
    case "model_page":
      await handlers.handleModelPage(parsed.sessionId, parsed.page);
      return;
    case "model_pick":
      await handlers.handleModelPick(parsed.sessionId, parsed.modelIndex);
      return;
    case "model_effort":
      await handlers.handleModelEffort(parsed.sessionId, parsed.modelIndex, parsed.effort);
      return;
    case "plan_expand":
      await handlers.toggleStatusCardSection(parsed.sessionId, true, "plan");
      return;
    case "plan_collapse":
      await handlers.toggleStatusCardSection(parsed.sessionId, false, "plan");
      return;
    case "agent_expand":
      await handlers.toggleStatusCardSection(parsed.sessionId, true, "agents");
      return;
    case "agent_collapse":
      await handlers.toggleStatusCardSection(parsed.sessionId, false, "agents");
      return;
    case "status_inspect":
      await handlers.handleStatusCardInspect(parsed.sessionId);
      return;
    case "status_interrupt":
      await handlers.handleStatusCardInterrupt(parsed.sessionId);
      return;
    case "final_open":
      await handlers.renderPersistedFinalAnswer(parsed.answerId, { expanded: true });
      return;
    case "final_close":
      await handlers.renderPersistedFinalAnswer(parsed.answerId, { expanded: false });
      return;
    case "final_page":
      await handlers.renderPersistedFinalAnswer(parsed.answerId, { expanded: true, page: parsed.page });
      return;
    case "plan_result_open":
      await handlers.renderPersistedPlanResult(parsed.answerId, { expanded: true, page: 1 });
      return;
    case "plan_result_close":
      await handlers.renderPersistedPlanResult(parsed.answerId, { expanded: false });
      return;
    case "plan_result_page":
      await handlers.renderPersistedPlanResult(parsed.answerId, { expanded: true, page: parsed.page });
      return;
    case "recent_output_open":
      await handlers.renderRecentOutputEntry(parsed.answerId, { expanded: true, page: 1 });
      return;
    case "recent_output_close":
      await handlers.renderRecentOutputEntry(parsed.answerId, { expanded: false });
      return;
    case "recent_output_page":
      await handlers.renderRecentOutputEntry(parsed.answerId, { expanded: true, page: parsed.page });
      return;
    case "result_send_file":
      await handlers.handleResultSendAction(parsed.answerId, "file");
      return;
    case "result_send_image":
      await handlers.handleResultSendAction(parsed.answerId, "image");
      return;
    case "runtime_page":
      await handlers.handleRuntimePreferencesPage(parsed.token, parsed.page);
      return;
    case "runtime_toggle":
      await handlers.handleRuntimePreferencesToggle(parsed.token, parsed.field);
      return;
    case "runtime_save":
      await handlers.handleRuntimePreferencesSave(parsed.token);
      return;
    case "runtime_reset":
      await handlers.handleRuntimePreferencesReset(parsed.token);
      return;
    case "runtime_close":
      await handlers.handleRuntimePreferencesClose(parsed.token);
      return;
    case "language_set":
      await handlers.handleLanguageSet(parsed.language);
      return;
    case "language_close":
      await handlers.handleLanguageClose();
      return;
    case "inspect_expand":
    case "inspect_page":
      await handlers.handleInspectView(parsed.sessionId, { collapsed: false, page: parsed.page });
      return;
    case "inspect_collapse":
      await handlers.handleInspectView(parsed.sessionId, { collapsed: true, page: 0 });
      return;
    case "inspect_close":
      await handlers.handleInspectClose(parsed.sessionId);
      return;
    case "notes_page":
      await handlers.handleNotesPage(parsed.sessionId, parsed.page);
      return;
    case "notes_close":
      await handlers.handleNotesClose(parsed.sessionId);
      return;
    case "plan_implement":
      await handlers.handlePlanImplement(parsed.answerId);
      return;
    case "rollback_page":
    case "rollback_back":
      await handlers.handleRollbackList(parsed.sessionId, parsed.page);
      return;
    case "rollback_pick":
      await handlers.handleRollbackPick(parsed.sessionId, parsed.page, parsed.targetIndex);
      return;
    case "rollback_confirm":
      await handlers.handleRollbackConfirm(parsed.sessionId, parsed.targetIndex);
      return;
    case "rollback_close":
      await handlers.handleRollbackClose(parsed.sessionId);
      return;
    case "interaction_decision":
      await handlers.handleInteractionDecision(parsed);
      return;
    case "interaction_question":
      await handlers.handleInteractionQuestion(parsed);
      return;
    case "interaction_text":
      await handlers.handleInteractionText(parsed);
      return;
    case "interaction_cancel":
      await handlers.handleInteractionCancel(parsed.interactionId);
      return;
    case "interaction_answer_expand":
      await handlers.handleInteractionAnswerToggle(parsed.interactionId, true);
      return;
    case "interaction_answer_collapse":
      await handlers.handleInteractionAnswerToggle(parsed.interactionId, false);
      return;
    case "hub_select":
      await handlers.handleHubSelect(parsed.token, parsed.version, parsed.slot);
      return;
  }

  const exhaustive: never = parsed;
  return exhaustive;
}
