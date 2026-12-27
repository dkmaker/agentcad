import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ChatSummary, DocumentRef } from "./protocol.ts";

const TITLE_LENGTH = 80;

/** The saved conversations and the FreeCAD document each one belongs to. */
export class Chats {
  private readonly cwd: string;
  private readonly dir: string;
  private readonly linksPath: string;
  /** Document uid by session id. The uid is stored in the FreeCAD file, so it survives renaming and moving. */
  private readonly links: Record<string, string>;

  constructor(cwd: string, agentDir: string) {
    this.cwd = cwd;
    this.dir = join(agentDir, "sessions");
    this.linksPath = join(agentDir, "chat-documents.json");
    this.links = readLinks(this.linksPath);
  }

  create(): SessionManager {
    return SessionManager.create(this.cwd, this.dir);
  }

  link(sessionId: string, document: DocumentRef | null): void {
    if (!document || this.links[sessionId] === document.uid) return;
    this.links[sessionId] = document.uid;
    writeFileSync(`${this.linksPath}.tmp`, JSON.stringify(this.links, null, 2));
    renameSync(`${this.linksPath}.tmp`, this.linksPath);
  }

  /** The document's chats and those without a document, newest first. */
  async list(document: DocumentRef | null): Promise<ChatSummary[]> {
    const sessions = await SessionManager.list(this.cwd, this.dir);
    return sessions
      .filter(({ id }) => this.links[id] === undefined || this.links[id] === document?.uid)
      .sort((a, b) => b.modified.getTime() - a.modified.getTime())
      .map(({ id, firstMessage, modified }) => ({
        id,
        title: firstMessage.replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH),
        modified: modified.toISOString(),
        linked: this.links[id] !== undefined,
      }));
  }

  async open(id: string): Promise<SessionManager> {
    const session = (await SessionManager.list(this.cwd, this.dir)).find((candidate) => candidate.id === id);
    if (!session) throw new Error("This chat no longer exists.");
    return SessionManager.open(session.path, this.dir);
  }

  /** The document's most recent chat, or a new one. */
  async latest(document: DocumentRef | null): Promise<SessionManager> {
    const recent = (await this.list(document)).find((chat) => chat.linked);
    return recent ? this.open(recent.id) : this.create();
  }
}

function readLinks(path: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}
