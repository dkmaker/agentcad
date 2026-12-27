import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  type SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Approvals } from "./approvals.ts";
import { Chats } from "./chats.ts";
import { freecadExtension } from "./extension.ts";
import { FreeCadBridge } from "./freecad.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";
import { type AgentInput, type AgentOutput, type DocumentRef, type ModelChoice, PROVIDERS, type ProviderId } from "./protocol.ts";
import { toThread } from "./thread.ts";

const DEFAULT_MODELS: Record<ProviderId, string> = {
  anthropic: "claude-sonnet-5-6",
  openrouter: "anthropic/claude-sonnet-5.6",
};

/** How often the UI gets a new thread snapshot while text streams in. */
const THREAD_INTERVAL_MS = 50;

type SessionMessage = AgentSession["messages"][number];

/**
 * One Pi session at a time, driven by records from the UI and FreeCAD. The open
 * chat follows the active document; a running chat keeps its document until it is done.
 */
export class AgentHost {
  private readonly send: (record: AgentOutput) => void;
  private readonly bridge: FreeCadBridge;
  private readonly approvals = new Approvals(() => this.scheduleThread());
  private readonly models: ModelRuntime;
  private readonly settings: SettingsManager;
  private readonly agentDir: string;
  private readonly workDir: string;
  private readonly chats: Chats;
  /** The document the open chat belongs to. */
  private document: DocumentRef | null = null;
  private activeDocument: DocumentRef | null = null;
  /** Changes of chat run one at a time; prompts wait for them. */
  private switching: Promise<void> = Promise.resolve();
  private session!: AgentSession;
  private unsubscribe: (() => void) | undefined;
  private streaming: SessionMessage | undefined;
  /** Tool calls of the open chat whose image the UI has. */
  private readonly sentImages = new Set<string>();
  private threadTimer: NodeJS.Timeout | undefined;

  private constructor(dataDir: string, models: ModelRuntime, send: (record: AgentOutput) => void) {
    this.send = send;
    this.models = models;
    this.bridge = new FreeCadBridge(send);
    this.agentDir = join(dataDir, "pi");
    this.workDir = join(dataDir, "workspace");
    mkdirSync(this.workDir, { recursive: true });
    this.settings = SettingsManager.create(this.workDir, this.agentDir);
    this.chats = new Chats(this.workDir, this.agentDir);
  }

  static async create(dataDir: string, send: (record: AgentOutput) => void): Promise<AgentHost> {
    const agentDir = join(dataDir, "pi");
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    const models = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: join(agentDir, "models.json"),
    });
    const host = new AgentHost(dataDir, models, send);
    await host.startSession(host.chats.create());
    return host;
  }

  async handle(input: AgentInput): Promise<void> {
    switch (input.type) {
      case "ready":
        this.sendConfig();
        this.sendThread();
        await this.sendChats();
        return;
      case "document":
        this.activeDocument = input.document;
        await this.followDocument(false);
        return;
      case "prompt":
        await this.switching;
        this.chats.link(this.session.sessionManager.getSessionId(), this.document);
        await this.session.prompt(input.text, { expandPromptTemplates: false });
        return;
      case "abort":
        await this.session.abort();
        return;
      case "new_session":
        await this.switchChat(async () => this.chats.create());
        return;
      case "open_chat":
        await this.switchChat(() => this.chats.open(input.id));
        return;
      case "approval":
        this.approvals.decide(input.toolCallId, input.decision);
        return;
      case "set_key":
        await this.models.login(input.provider, "api_key", { prompt: async () => input.key.trim(), notify: () => {} });
        await this.useAvailableModel();
        this.sendConfig();
        return;
      case "remove_key":
        await this.models.logout(input.provider);
        await this.useAvailableModel();
        this.sendConfig();
        return;
      case "set_model": {
        const model = this.models.getModel(input.provider, input.id);
        if (!model) throw new Error(`Unknown model: ${input.provider}/${input.id}`);
        await this.session.setModel(model, { persist: true });
        this.sendConfig();
        return;
      }
      case "tool_result":
        this.bridge.handleResult(input);
    }
  }

  async dispose(): Promise<void> {
    await this.closeSession();
    await this.models.dispose();
  }

  private switchChat(open: () => Promise<SessionManager>): Promise<void> {
    const change = this.switching.then(async () => {
      this.setDocument(this.activeDocument);
      await this.startSession(await open());
      this.sendConfig();
      this.sendThread();
      await this.sendChats();
    });
    this.switching = change.catch(() => {});
    return change;
  }

  /**
   * Open the active document's chat, unless the open chat is running; then this
   * runs again when it is done. `afterRun` marks that second call.
   */
  private async followDocument(afterRun: boolean): Promise<void> {
    await this.switching;
    if (this.session.isStreaming) return;
    const next = this.activeDocument;
    const previous = this.document;
    // A chat without a document belongs to the one that was opened during its run.
    const adopt = afterRun && !previous && next !== null;
    if (previous?.uid === next?.uid || adopt) {
      this.setDocument(next);
      if (adopt) this.chats.link(this.session.sessionManager.getSessionId(), next);
      return this.sendChats();
    }
    await this.switchChat(() => this.chats.latest(this.document));
  }

  private setDocument(document: DocumentRef | null): void {
    this.document = document;
    this.bridge.document = document?.name ?? null;
  }

  private async closeSession(): Promise<void> {
    if (!this.session) return;
    this.approvals.reset();
    this.unsubscribe?.();
    await this.session.abort();
    this.session.dispose();
    this.streaming = undefined;
    this.sentImages.clear();
  }

  private async startSession(sessionManager: SessionManager): Promise<void> {
    await this.closeSession();
    const resourceLoader = new DefaultResourceLoader({
      cwd: this.workDir,
      agentDir: this.agentDir,
      settingsManager: this.settings,
      extensionFactories: [{ name: "freecad", factory: freecadExtension(this.bridge, this.approvals) }],
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: SYSTEM_PROMPT,
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd: this.workDir,
      agentDir: this.agentDir,
      modelRuntime: this.models,
      settingsManager: this.settings,
      sessionManager,
      resourceLoader,
      noTools: "builtin",
      model: this.preferredModel(),
    });
    this.session = session;
    this.unsubscribe = session.subscribe((event) => {
      if (event.type === "message_start" || event.type === "message_update") this.streaming = event.message;
      else if (event.type === "message_end") {
        this.streaming = undefined;
        if (event.message.role === "assistant" && event.message.stopReason === "error") {
          this.sendError(event.message.errorMessage ?? "The model request failed.");
        }
      }
      this.scheduleThread();
      if (event.type === "agent_settled") {
        this.followDocument(true).catch((error: Error) => this.sendError(error.message));
      }
    });
    await session.bindExtensions({ onError: (error) => this.sendError(error.error) });
  }

  private configuredProviders(): ProviderId[] {
    return PROVIDERS.filter((provider) => this.models.hasConfiguredAuth(provider));
  }

  /** The saved model if its provider has a key, else the default of the first provider that has one. */
  private preferredModel() {
    const configured = this.configuredProviders();
    const provider = this.settings.getDefaultProvider();
    const id = this.settings.getDefaultModel();
    if (id && configured.some((candidate) => candidate === provider)) {
      const saved = this.models.getModel(provider!, id);
      if (saved) return saved;
    }
    const fallback = configured[0] ?? "anthropic";
    return this.models.getModel(fallback, DEFAULT_MODELS[fallback]);
  }

  private async useAvailableModel(): Promise<void> {
    const configured = this.configuredProviders();
    if (configured.length === 0 || configured.some((provider) => provider === this.session.model?.provider)) return;
    const model = this.preferredModel();
    if (model) await this.session.setModel(model);
  }

  private sendConfig(): void {
    const configured = this.configuredProviders();
    const models = configured.flatMap((provider): ModelChoice[] =>
      this.models
        .getModels(provider)
        .filter((model) => provider === "anthropic" || /^anthropic\/[^:]+$/.test(model.id))
        .map((model) => ({ provider, id: model.id, name: model.name })),
    );
    const model = this.session.model;
    this.send({
      to: "ui",
      type: "config",
      models,
      configured,
      current: model ? { provider: model.provider, id: model.id } : null,
    });
  }

  private async sendChats(): Promise<void> {
    this.send({
      to: "ui",
      type: "chats",
      document: this.document?.label ?? null,
      current: this.session.sessionManager.getSessionId(),
      chats: await this.chats.list(this.document),
    });
  }

  private scheduleThread(): void {
    this.threadTimer ??= setTimeout(() => this.sendThread(), THREAD_INTERVAL_MS);
  }

  private sendThread(): void {
    clearTimeout(this.threadTimer);
    this.threadTimer = undefined;
    const messages = this.session.messages;
    this.sendImages(messages);
    const partial = this.streaming && !messages.includes(this.streaming) ? [this.streaming] : [];
    this.send({
      to: "ui",
      type: "thread",
      items: toThread(this.session.sessionManager.getSessionId(), [...messages, ...partial]),
      isRunning: this.session.isStreaming,
      pendingApprovals: this.approvals.pending,
    });
  }

  private sendImages(messages: readonly SessionMessage[]): void {
    for (const message of messages) {
      if (message.role !== "toolResult" || this.sentImages.has(message.toolCallId)) continue;
      const image = message.content.find((part) => part.type === "image");
      if (!image) continue;
      this.sentImages.add(message.toolCallId);
      this.send({
        to: "ui",
        type: "image",
        toolCallId: message.toolCallId,
        src: `data:${image.mimeType};base64,${image.data}`,
      });
    }
  }

  private sendError(message: string): void {
    this.send({ to: "ui", type: "error", message });
  }
}
