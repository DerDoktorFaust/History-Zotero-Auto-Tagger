import { pluginVersion } from "../version.ts";
import type { Phase4Commands } from "./phase4.ts";
import type { VocabularyState } from "../vocabulary/engine.ts";
import { vocabularyDiagnostic } from "../vocabulary/diagnostics.ts";
import type {
  BootstrapData,
  ItemMenuContext,
  PromptService,
  ZoteroHost,
} from "./api.ts";
import {
  processSequentially,
  type PdfExtractionService,
} from "../pdf/extraction.ts";
import { attachmentLabel, formatExtraction } from "../pdf/diagnostics.ts";
import { publicationIdentity } from "./pdf-source.ts";
import {
  canClassify,
  isPublication,
  selectionDiagnostic,
  resolveSelection,
} from "../selection.ts";

const NAME = "History Zotero Auto-Tagger";
export const PLUGIN_ID = "history-auto-tagger@history-zotero-auto-tagger";
export const MENU_ID = "history-auto-tagger-classify";
export const PANE_ID = "history-auto-tagger-preferences";

export class HistoryAutoTaggerPlugin {
  private menuRegistration?: string;
  private paneRegistration?: string;
  private active = false;
  private vocabulary?: VocabularyState;
  private extractionRun?: { stopped: boolean };

  constructor(
    private readonly host: ZoteroHost,
    private readonly prompt: PromptService,
    private readonly extraction?: PdfExtractionService,
    private readonly loadVocabulary?: (
      rootURI: string,
    ) => Promise<VocabularyState>,
    private readonly phase4?: Phase4Commands,
  ) {}

  setVocabulary(state: VocabularyState) {
    this.vocabulary = state;
  }

  async startup(data: BootstrapData): Promise<void> {
    if (this.active) return;
    if (data.id !== PLUGIN_ID) throw new Error("Unexpected plugin ID");

    try {
      this.phase4?.configureReview(
        "chrome://history-auto-tagger/",
        pluginVersion(data.version),
      );
      if (this.loadVocabulary) {
        this.vocabulary = await this.loadVocabulary(data.rootURI);
        if (this.vocabulary.status === "invalid")
          this.host.logError(
            new Error("[History Zotero Auto-Tagger] " + this.vocabulary.reason),
          );
      }
      this.paneRegistration = await this.host.PreferencePanes.register({
        pluginID: data.id,
        id: PANE_ID,
        src: data.rootURI + "content/preferences.xhtml",
        label: NAME,
        ...(this.phase4
          ? { scripts: [data.rootURI + "content/preferences.js"] }
          : {}),
      });

      const registration = this.host.MenuManager.registerMenu({
        pluginID: data.id,
        menuID: MENU_ID,
        target: "main/library/item",
        menus: [
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              // In Zotero 11 the label can be set on its native menu element.
              const resolved = this.resolve(context.items ?? []);
              context.menuElem.setAttribute(
                "label",
                resolved.publications.length === 1
                  ? "Classify with AI"
                  : `Classify with AI (${resolved.publications.length} publications)`,
              );
              const items = resolved.publications;
              context.setVisible(this.active && items.some(isPublication));
              context.setEnabled(
                this.active &&
                  canClassify(items) &&
                  !this.extractionRun &&
                  !this.phase4?.busy &&
                  (!this.phase4 || this.vocabulary?.status === "ready"),
              );
            },
            onCommand: (_event, context) => {
              if (!this.active) return;
              if (this.phase4) {
                if (
                  !this.extractionRun &&
                  this.vocabulary?.status === "ready" &&
                  canClassify(this.resolve(context.items ?? []).publications)
                )
                  return this.phase4.classify(
                    context.menuElem.ownerDocument.defaultView,
                    this.resolve(context.items ?? []).publications,
                    this.vocabulary.engine,
                    this.resolve(context.items ?? []).rejected,
                  );
                return;
              }
              try {
                const items = context.items ?? [];
                this.prompt.alert(
                  context.menuElem.ownerDocument.defaultView,
                  NAME,
                  selectionDiagnostic(items),
                );
                this.host.debug(`[${NAME}] Selection diagnostic displayed.`);
              } catch (error) {
                this.logError("Unable to display selection diagnostic", error);
                this.prompt.alert(
                  context.menuElem.ownerDocument.defaultView,
                  NAME,
                  "The selection diagnostic failed. See Zotero's error console.",
                );
              }
            },
          },
          this.pdfMenu("PDF extraction diagnostic — first 30 pages", 30),
          this.pdfMenu("PDF extraction diagnostic — complete PDF", null),
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "Stop PDF extraction after current PDF",
              );
              const running =
                this.active &&
                !!this.extractionRun &&
                !this.extractionRun.stopped;
              context.setVisible(running);
              context.setEnabled(running);
            },
            onCommand: (_event, context) => {
              if (!this.extractionRun) return;
              this.extractionRun.stopped = true;
              this.prompt.alert(
                context.menuElem.ownerDocument.defaultView,
                NAME,
                "Cancellation requested. Zotero's current PDF worker request may finish, and no further PDFs will be scheduled.",
              );
            },
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "Vocabulary engine diagnostics…",
              );
              context.setVisible(this.active && !!this.loadVocabulary);
              context.setEnabled(this.active && !!this.loadVocabulary);
            },
            onCommand: (_event, context) =>
              this.runVocabularyDiagnostic(context),
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "EPUB extraction diagnostic…",
              );
              context.setVisible(
                this.active &&
                  !!this.phase4 &&
                  (context.items ?? []).some(isPublication),
              );
              context.setEnabled(
                this.active &&
                  !!this.phase4 &&
                  !this.phase4.busy &&
                  !this.extractionRun &&
                  context.items?.length === 1 &&
                  canClassify(context.items ?? []),
              );
            },
            onCommand: (_event, context) => {
              if (
                this.active &&
                this.phase4 &&
                !this.extractionRun &&
                context.items?.length === 1 &&
                canClassify(context.items)
              )
                return this.phase4.epubDiagnostic(
                  context.menuElem.ownerDocument.defaultView,
                  context.items[0]!,
                );
            },
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "Cancel classification or embedding preparation",
              );
              context.setVisible(this.active && !!this.phase4?.busy);
              context.setEnabled(this.active && !!this.phase4?.busy);
            },
            onCommand: () => this.phase4?.cancel(),
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute("label", "Classification Manager…");
              context.setVisible(this.active && !!this.phase4);
              context.setEnabled(this.active && !!this.phase4);
            },
            onCommand: (_event, context) =>
              this.phase4?.classificationManager(
                context.menuElem.ownerDocument.defaultView,
              ),
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute("label", "Tag Management…");
              context.setVisible(this.active && !!this.phase4);
              context.setEnabled(this.active && !!this.phase4);
            },
            onCommand: (_event, context) =>
              this.phase4?.tagManagement(
                context.menuElem.ownerDocument.defaultView,
                (context.items ?? []).filter(isPublication),
              ),
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "Classification Statistics…",
              );
              const enabled =
                this.active && !!this.host.HistoryAutoTaggerStatistics;
              context.setVisible(enabled);
              context.setEnabled(enabled);
            },
            onCommand: async (_event, context) => {
              try {
                await this.host.HistoryAutoTaggerStatistics?.open(
                  context.menuElem.ownerDocument.defaultView,
                );
              } catch (error) {
                this.prompt.alert(
                  context.menuElem.ownerDocument.defaultView,
                  NAME,
                  error instanceof Error
                    ? error.message
                    : "Statistics unavailable.",
                );
              }
            },
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                "Classify with another model...",
              );
              context.setVisible(
                this.active &&
                  !!this.phase4 &&
                  this.resolve(context.items ?? []).publications.length > 0,
              );
              context.setEnabled(
                this.active &&
                  !!this.phase4 &&
                  !this.phase4.busy &&
                  !this.extractionRun &&
                  this.vocabulary?.status === "ready",
              );
            },
            onCommand: (_event, context) => {
              if (this.vocabulary?.status === "ready")
                return this.phase4?.classifyWithAnotherModel(
                  context.menuElem.ownerDocument.defaultView,
                  this.resolve(context.items ?? []).publications,
                  this.vocabulary.engine,
                );
            },
          },
          {
            menuType: "menuitem",
            onShowing: (_event, context) => {
              context.menuElem.setAttribute("label", "Vocabulary Explorer…");
              const enabled =
                this.active &&
                !!this.host.HistoryAutoTaggerVocabularies?.openExplorer;
              context.setVisible(enabled);
              context.setEnabled(enabled);
            },
            onCommand: async (_event, context) => {
              try {
                await this.host.HistoryAutoTaggerVocabularies?.openExplorer?.(
                  context.menuElem.ownerDocument.defaultView,
                );
              } catch (error) {
                this.prompt.alert(
                  context.menuElem.ownerDocument.defaultView,
                  NAME,
                  error instanceof Error
                    ? error.message
                    : "Vocabulary Explorer unavailable.",
                );
              }
            },
          },
          ...[false, true].map((regenerate) => ({
            menuType: "menuitem" as const,
            onShowing: (_event: Event, context: ItemMenuContext) => {
              context.menuElem.setAttribute(
                "label",
                regenerate ? "Regenerate embeddings…" : "Generate embeddings…",
              );
              context.setVisible(
                this.active &&
                  !!this.phase4 &&
                  this.resolve(context.items ?? []).publications.length > 0,
              );
              context.setEnabled(
                this.active &&
                  !this.extractionRun &&
                  !this.phase4?.busy &&
                  this.vocabulary?.status === "ready",
              );
            },
            onCommand: async (_event: Event, context: ItemMenuContext) => {
              if (
                this.active &&
                !this.extractionRun &&
                this.vocabulary?.status === "ready"
              )
                await this.phase4?.generateEmbeddings(
                  context.menuElem.ownerDocument.defaultView!,
                  this.resolve(context.items ?? []).publications,
                  this.vocabulary.engine,
                  regenerate,
                );
            },
          })),
        ],
      });
      if (!registration) throw new Error("Item menu registration failed");
      this.menuRegistration = registration;
      this.active = true;
      this.host.debug(`[${NAME}] Started version ${data.version}.`);
    } catch (error) {
      this.shutdown();
      this.logError("Startup failed", error);
      throw error;
    }
  }

  private resolve(items: readonly import("./api.ts").BibliographicItem[]) {
    const host = this.host as ZoteroHost & {
      Items?: {
        get(id: number): import("./api.ts").BibliographicItem | undefined;
      };
    };
    return resolveSelection(items, (id) => host.Items?.get(id));
  }

  shutdown(): void {
    this.active = false;
    this.phase4?.shutdown();
    if (this.extractionRun) this.extractionRun.stopped = true;
    if (this.menuRegistration) {
      const id = this.menuRegistration;
      this.menuRegistration = undefined;
      try {
        if (!this.host.MenuManager.unregisterMenu(id)) {
          this.logError(
            "Menu removal failed",
            new Error("Menu was not registered"),
          );
        }
      } catch (error) {
        this.logError("Menu removal failed", error);
      }
    }
    if (this.paneRegistration) {
      const id = this.paneRegistration;
      this.paneRegistration = undefined;
      try {
        this.host.PreferencePanes.unregister(id);
      } catch (error) {
        this.logError("Preferences pane removal failed", error);
      }
    }
    this.host.debug(`[${NAME}] Stopped.`);
  }

  private runVocabularyDiagnostic(context: ItemMenuContext): void {
    if (!this.active || !this.vocabulary) return;
    const parent = context.menuElem.ownerDocument.defaultView;
    const state = this.vocabulary;
    const status = vocabularyDiagnostic(state, "");
    const input = { value: "" };
    try {
      if (state.status === "invalid" || !this.prompt.prompt) {
        this.prompt.alert(parent, NAME, status);
        return;
      }
      if (
        !this.prompt.prompt(
          parent,
          NAME,
          status +
            "\n\nEnter a search expression or use inherit: Bavaria. Leave blank for status.",
          input,
          null,
          { value: false },
        )
      )
        return;
      this.prompt.alert(parent, NAME, vocabularyDiagnostic(state, input.value));
    } catch (error) {
      this.logError("Vocabulary diagnostic failed", error);
      this.prompt.alert(
        parent,
        NAME,
        "The vocabulary diagnostic failed. See Zotero's local error console.",
      );
    }
  }

  private pdfMenu(label: string, maxPages: number | null) {
    return {
      menuType: "menuitem" as const,
      onShowing: (_event: Event, context: ItemMenuContext) => {
        const items = context.items ?? [];
        context.menuElem.setAttribute("label", label);
        context.setVisible(
          this.active && !!this.extraction && items.some(isPublication),
        );
        context.setEnabled(
          this.active &&
            !!this.extraction &&
            !this.extractionRun &&
            !this.phase4?.busy &&
            canClassify(items),
        );
      },
      onCommand: (_event: Event, context: ItemMenuContext) =>
        this.runExtraction(context, maxPages),
    };
  }

  private async runExtraction(
    context: ItemMenuContext,
    maxPages: number | null,
  ): Promise<void> {
    if (
      !this.active ||
      !this.extraction ||
      this.extractionRun ||
      this.phase4?.busy
    )
      return;
    const parent = context.menuElem.ownerDocument.defaultView;
    const selection = context.items ?? [];
    if (!canClassify(selection)) return;

    const run = { stopped: false };
    this.extractionRun = run;
    const signal = {
      get stopped() {
        return run.stopped || !!parent?.closed;
      },
    };
    try {
      const publications = selection.map(publicationIdentity);
      await processSequentially(
        this.extraction,
        publications,
        {
          maxPages,
          signal,
          choose: (candidates, publication) => {
            if (signal.stopped || !this.prompt.select) return null;
            const selected = { value: 0 };
            const accepted = this.prompt.select(
              parent,
              NAME,
              `Choose a local PDF for ${publication.title}. Only the selected attachment will be extracted.`,
              candidates.map(attachmentLabel),
              selected,
            );
            return accepted ? (candidates[selected.value] ?? null) : null;
          },
          confirmLarge: (attachment) =>
            this.prompt.confirm?.(
              parent,
              NAME,
              `${attachmentLabel(attachment)} is large. Zotero reads the full PDF file into memory even for limited-page extraction. Continue?`,
            ) ?? false,
        },
        (result, index) => {
          if (signal.stopped || !this.active) return false;
          const report = formatExtraction(result);
          const hasNext =
            index + 1 < publications.length && result.status !== "cancelled";
          if (hasNext && this.prompt.confirm) {
            return this.prompt.confirm(
              parent,
              NAME,
              `${report}\n\nContinue to the next publication (${index + 2} of ${publications.length})? Cancel stops the remaining work.`,
            );
          }
          this.prompt.alert(parent, NAME, report);
          return !hasNext;
        },
      );
    } catch (error) {
      this.logError("PDF diagnostic failed", error);
      if (!signal.stopped && this.active)
        this.prompt.alert(
          parent,
          NAME,
          "The PDF diagnostic failed. See Zotero's local error console.",
        );
    } finally {
      if (this.extractionRun === run) this.extractionRun = undefined;
    }
  }

  private logError(message: string, error: unknown): void {
    // Keep bibliographic titles and settings out of persistent diagnostic logs.
    this.host.logError(
      new Error(
        `[${NAME}] ${message} (${error instanceof Error ? error.name : "unknown error"})`,
      ),
    );
  }
}
