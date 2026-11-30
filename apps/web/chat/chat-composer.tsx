/**
 * Interactive chat composer with slash commands, voice dictation, file/sample attachments,
 * and hero vs dock layout variants. Extracted from `apps/web/main.tsx`.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useAui } from "@assistant-ui/react";
import { Mic, MicOff, Paperclip, PenTool, Play, Square, X } from "lucide-react";
import { MAX_MESSAGE_LENGTH } from "../../../packages/contracts/domain";
import type { PublicAgentCatalogItem } from "../../../packages/contracts/custom-agents";
import type { DomainPack } from "../../../packages/contracts/domain-packs";
import {
  AgentMentionMenu,
  extractActiveMentionQuery,
  matchAgentMentions,
  matchSlashCommands,
  SLASH_COMMANDS,
  SlashCommandMenu,
  type SlashCommand,
} from "../chat-rich-ux";
import {
  AttachmentChipList, composeMessageWithAttachments, createSampleAttachment,
  NextSuggestionChips, readAttachmentFile, SAMPLE_UPLOAD_DOCUMENTS, useVoiceInput,
  type ComposerAttachment, type NextSuggestion,
} from "../composer-extras";
import { StarterPrompts } from "./chat-messages";

export interface ComposerProps {
  draft: string;
  onDraft: (value: string) => void;
  running: boolean;
  pending: boolean;
  disabled: boolean;
  adminChat: boolean;
  notice: string;
  input: React.RefObject<HTMLTextAreaElement | null>;
  showStarters: boolean;
  hero?: boolean;
  nextSuggestions: NextSuggestion[];
  domainPack?: DomainPack;
  onOpenAdvisor?: () => void;
  onOpenMemory?: () => void;
  onOpenFutures?: () => void;
  onOpenWatch?: () => void;
  onOpenDelegate?: () => void;
  onOpenSketch?: () => void;
}

export function Composer({
  draft, onDraft, running, pending, disabled, adminChat, notice, input, showStarters, hero,
  nextSuggestions, domainPack, onOpenAdvisor, onOpenMemory, onOpenFutures, onOpenWatch, onOpenDelegate, onOpenSketch,
}: ComposerProps) {
  const aui = useAui();
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [queuedPrompts, setQueuedPrompts] = useState<string[]>([]);
  const [localNotice, setLocalNotice] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [sampleMenuOpen, setSampleMenuOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [savedAgents, setSavedAgents] = useState<PublicAgentCatalogItem[]>([]);
  const [tenantSlashCommands, setTenantSlashCommands] = useState<SlashCommand[]>(SLASH_COMMANDS);
  useEffect(() => {
    let active = true;
    const domainId = domainPack?.id;
    const domainQuery = domainId ? `?domain=${encodeURIComponent(domainId)}` : "";
    fetch(`/api/slash-commands${domainQuery}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { commands?: SlashCommand[] } | null) => {
        if (active && Array.isArray(data?.commands)) {
          setTenantSlashCommands(data.commands);
        }
      })
      .catch(() => { /* keep fallback defaults */ });
    const audience = adminChat ? "operator" : "customer";
    const activeDomain = domainPack?.id ?? "wealth";
    const agentParams = new URLSearchParams({ audience });
    if (!adminChat) agentParams.set("domain", activeDomain);
    fetch(`/api/agents?${agentParams.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { agents?: PublicAgentCatalogItem[] } | null) => {
        if (active && Array.isArray(data?.agents)) {
          setSavedAgents(data.agents);
        }
      })
      .catch(() => { /* ignore */ });
    return () => { active = false; };
  }, [domainPack?.id, adminChat]);
  const slashCommands = useMemo(() => matchSlashCommands(draft, tenantSlashCommands), [draft, tenantSlashCommands]);
  const matchedAgents = useMemo(() => matchAgentMentions(draft, savedAgents), [draft, savedAgents]);
  useEffect(() => { setSlashIndex(0); }, [slashCommands.length, draft]);
  useEffect(() => { setMentionIndex(0); }, [matchedAgents.length, draft]);

  const pickAgentMention = (agent: PublicAgentCatalogItem) => {
    const active = extractActiveMentionQuery(draft);
    const next = active
      ? `${draft.slice(0, active.start)}@${agent.handle} `
      : `@${agent.handle} ${draft}`;
    onDraft(next);
    window.requestAnimationFrame(() => {
      const el = input.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  const runSlashCommand = (cmd: SlashCommand) => {
    onDraft("");
    if (cmd.action === "prompt" && cmd.prompt) {
      aui.thread().append(cmd.prompt);
    } else if (cmd.action === "advisor") {
      onOpenAdvisor?.();
    } else if (cmd.action === "memory") {
      onOpenMemory?.();
    } else if (cmd.action === "futures") {
      onOpenFutures?.();
    } else if (cmd.action === "watch") {
      onOpenWatch?.();
    } else if (cmd.action === "delegate") {
      onOpenDelegate?.();
    } else if (cmd.action === "upload") {
      fileInput.current?.click();
    }
  };

  const voice = useVoiceInput({
    onTranscript: (text) => {
      setLocalNotice("");
      onDraft(text);
    },
    onError: (msg) => setLocalNotice(msg),
  });

  useEffect(() => () => {
    for (const item of attachments) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
  }, [attachments]);

  const addFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setLocalNotice("");
    const incoming = Array.from(fileList).slice(0, Math.max(0, 4 - attachments.length));
    if (!incoming.length) {
      setLocalNotice("You can attach up to 4 files per message.");
      return;
    }
    const parsed = await Promise.all(incoming.map((file) => readAttachmentFile(file)));
    setAttachments((prev) => [...prev, ...parsed]);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  // Automatically dispatch the next queued follow-up as soon as the current response finishes
  useEffect(() => {
    if (running || pending || disabled || queuedPrompts.length === 0) return;
    const [next, ...rest] = queuedPrompts;
    setQueuedPrompts(rest);
    if (next) aui.thread().append(next);
  }, [running, pending, disabled, queuedPrompts, aui]);

  const canSubmit = !disabled && (Boolean(draft.trim()) || attachments.length > 0);
  const send = () => {
    if (!canSubmit) return;
    if (voice.listening) voice.stop();
    const payload = composeMessageWithAttachments(draft, attachments);
    setAttachments([]);
    setLocalNotice("");
    if (running || pending) {
      setQueuedPrompts((prev) => [...prev, payload]);
      onDraft("");
      window.requestAnimationFrame(() => input.current?.focus());
      return;
    }
    aui.thread().append(payload);
  };

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (matchedAgents.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((i) => (i + 1) % matchedAgents.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((i) => (i - 1 + matchedAgents.length) % matchedAgents.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        const active = extractActiveMentionQuery(draft);
        onDraft(active ? draft.slice(0, active.start).trimEnd() : "");
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const picked = matchedAgents[mentionIndex] ?? matchedAgents[0];
        if (picked) pickAgentMention(picked);
        return;
      }
    }
    if (slashCommands.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex((i) => (i + 1) % slashCommands.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex((i) => (i - 1 + slashCommands.length) % slashCommands.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onDraft("");
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const picked = slashCommands[slashIndex] ?? slashCommands[0];
        if (picked) runSlashCommand(picked);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }
  const nearLimit = draft.length > MAX_MESSAGE_LENGTH * 0.8;
  const activeNotice = notice || localNotice;

  return <div className={hero ? "composer-area composer-hero" : "composer-area composer-dock"}>
    <div className="composer-inner">
      {!hero && showStarters && <StarterPrompts disabled={disabled || pending} adminChat={adminChat} />}
      {!hero && !showStarters && !running && (
        <NextSuggestionChips
          suggestions={nextSuggestions}
          disabled={disabled || pending}
          onPick={(prompt) => aui.thread().append(prompt)}
        />
      )}
      {activeNotice && <div className="request-notice" role="status">{activeNotice}</div>}
      {queuedPrompts.length > 0 && (
        <div className="composer-queue-strip" role="status" aria-live="polite">
          {queuedPrompts.map((q, idx) => (
            <div key={idx} className="composer-queue-pill">
              <span className="composer-queue-tag">Queued{queuedPrompts.length > 1 ? ` #${idx + 1}` : ""}</span>
              <span className="composer-queue-text">{q}</span>
              <button
                type="button"
                className="composer-queue-remove"
                aria-label={`Remove queued question: ${q}`}
                title="Remove from queue"
                onClick={() => setQueuedPrompts((prev) => prev.filter((_, i) => i !== idx))}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
      {pending && !running && !activeNotice && !queuedPrompts.length && <div className="submit-status" role="status">Sending…</div>}
      <div className="composer-slash-wrap">
      <AgentMentionMenu
        agents={matchedAgents}
        activeIndex={mentionIndex}
        domainLabel={adminChat ? "All Domains" : (domainPack?.label ?? "Wealth Advisory")}
        onPick={pickAgentMention}
      />
      <SlashCommandMenu commands={slashCommands} activeIndex={slashIndex} onPick={runSlashCommand} />
      <form
        className={"composer" + (dragOver ? " is-drag-over" : "") + (attachments.length ? " has-attachments" : "")}
        onSubmit={(event) => { event.preventDefault(); send(); }}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          void addFiles(event.dataTransfer.files);
        }}
      >
        <AttachmentChipList attachments={attachments} onRemove={removeAttachment} />
        <div className="composer-input-row">
          <div className="composer-field">
            <label className="sr-only" htmlFor="composer-input">Your question</label>
            <textarea id="composer-input" ref={input} rows={1} value={draft} maxLength={MAX_MESSAGE_LENGTH}
              placeholder={voice.listening ? "Listening… speak your question" : running ? "Ask a follow-up anytime…" : (domainPack?.composerPlaceholder ?? "Ask a question…")}
              onChange={(event) => onDraft(event.target.value)} onKeyDown={onKeyDown} />
          </div>
          <div className="composer-tools">
            <button
              type="button"
              className={"composer-tool-btn composer-slash-btn composer-mention-btn" + (matchedAgents.length > 0 ? " is-active" : "")}
              aria-label="Mention a saved @agent"
              aria-pressed={matchedAgents.length > 0}
              title="Invoke a saved specialist agent (@)"
              disabled={disabled || pending}
              onClick={() => {
                if (matchedAgents.length > 0) {
                  const active = extractActiveMentionQuery(draft);
                  onDraft(active ? draft.slice(0, active.start).trimEnd() : "");
                } else {
                  const prefix = draft && !draft.endsWith(" ") ? `${draft} @` : `${draft}@`;
                  onDraft(prefix);
                  input.current?.focus();
                }
              }}
            >
              @
            </button>
            <button
              type="button"
              className={"composer-tool-btn composer-slash-btn" + (slashCommands.length > 0 ? " is-active" : "")}
              aria-label="Open slash commands"
              aria-pressed={slashCommands.length > 0}
              title="Browse tenant slash commands (/)"
              disabled={disabled || pending}
              onClick={() => {
                if (draft.trimStart().startsWith("/")) {
                  onDraft("");
                } else {
                  onDraft("/");
                  input.current?.focus();
                }
              }}
            >
              /
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="sr-only"
              accept=".pdf,.csv,.txt,.json,.md,.log,.png,.jpg,.jpeg,.webp"
              onChange={(event) => {
                void addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <div className="composer-attach-wrap">
              <button
                type="button"
                className="composer-tool-btn"
                aria-label="Attach file"
                title="Attach invoice, CSV, log, PDF, or pick a sample document"
                disabled={disabled || pending}
                onClick={() => setSampleMenuOpen((open) => !open)}
              >
                <Paperclip size={16} aria-hidden="true" />
              </button>
              {sampleMenuOpen && (
                <div className="composer-sample-menu" role="menu" aria-label="Document to Action upload">
                  <button
                    type="button"
                    className="composer-sample-item is-primary"
                    onClick={() => {
                      setSampleMenuOpen(false);
                      fileInput.current?.click();
                    }}
                  >
                    Upload file from computer…
                  </button>
                  {!adminChat && onOpenSketch && (
                    <button
                      type="button"
                      className="composer-sample-item"
                      onClick={() => {
                        setSampleMenuOpen(false);
                        onOpenSketch();
                      }}
                    >
                      Draw or upload picture → Live UI…
                    </button>
                  )}
                  <div className="composer-sample-divider">Or attach sample document:</div>
                  {SAMPLE_UPLOAD_DOCUMENTS.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      className="composer-sample-item"
                      onClick={() => {
                        const att = createSampleAttachment(doc.id);
                        if (att) setAttachments((prev) => [...prev.slice(0, 3), att]);
                        setSampleMenuOpen(false);
                      }}
                    >
                      {doc.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!adminChat && onOpenSketch && (
              <button
                type="button"
                className="composer-tool-btn"
                aria-label="Sketch or upload picture to generate dashboard"
                title="Draw a wireframe or upload a picture to generate a live dashboard"
                disabled={disabled || pending}
                onClick={onOpenSketch}
              >
                <PenTool size={15} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={"composer-tool-btn" + (voice.listening ? " is-listening" : "")}
              aria-label={voice.listening ? "Stop voice input" : "Voice input"}
              aria-pressed={voice.listening}
              title={voice.listening ? "Stop voice dictation" : "Dictate with microphone"}
              disabled={disabled || pending}
              onClick={() => voice.toggle(draft)}
            >
              {voice.listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
            </button>
            {running && !canSubmit ? (
              <button
                className="send-button stop-button"
                type="button"
                disabled={pending}
                aria-label="End running task"
                title="End running task"
                onClick={() => aui.thread().cancelRun()}
              >
                <Square size={12} fill="currentColor" aria-hidden="true" />
              </button>
            ) : (
              <button
                className="send-button play-button"
                type="submit"
                disabled={!canSubmit}
                aria-label={running ? "Queue next message" : "Send message"}
                title={running ? "Queue next message (sends automatically when current reply finishes)" : "Send message"}
              >
                <Play size={14} fill="currentColor" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </form>
      </div>
      <div className="composer-footer-row">
        <span className="composer-guardrail">
          {voice.listening
            ? <span className="voice-live-badge"><span aria-hidden="true" />Listening via microphone…</span>
            : (adminChat ? "Admin test environment" : null)}
        </span>
        <div className="composer-footer-right">
          {nearLimit && <span className="composer-count">{draft.length}/{MAX_MESSAGE_LENGTH}</span>}
          <p className="composer-hint">Type @ for agents <span aria-hidden="true">·</span> / for commands <span aria-hidden="true">·</span> Enter to send <span aria-hidden="true">·</span> Shift+Enter for a new line</p>
        </div>
      </div>
      {hero && showStarters && <StarterPrompts disabled={disabled || pending} adminChat={adminChat} />}
    </div>
  </div>;
}
