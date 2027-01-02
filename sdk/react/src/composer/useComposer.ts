"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { isImeComposition } from "../internal/ime.js";

/** Options for {@link useComposer}. */
export interface UseComposerOptions {
  /** Called with the trimmed message when the user submits. */
  readonly onSubmit: (message: string) => void;
  /** Prevents submission and disables the textarea. */
  readonly disabled?: boolean;
  /**
   * Maximum height (px) before the textarea scrolls instead of growing.
   * @default 240
   */
  readonly maxHeight?: number;
  /** Auto-focus the textarea when `disabled` transitions from true to false. */
  readonly autoFocusOnEnable?: boolean;
  /**
   * The text the textarea starts with, read once when the hook mounts:
   * a message written for the person, which they may send as it is or
   * change. Later values are ignored, so what they typed is never replaced.
   */
  readonly initialMessage?: string;
}

/** Return value of {@link useComposer}. */
export interface UseComposerReturn {
  /** Current message text. */
  readonly message: string;
  /** Replace the current message text; the textarea grows to it as it would to typed text. */
  readonly setMessage: (value: string) => void;
  /** Ref to attach to the `<textarea>` element. */
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  /**
   * Spread-ready props for the `<textarea>` element.
   *
   * Includes `ref`, `value`, `onChange`, `onKeyDown`, and `disabled`.
   * Consumers can override individual props by spreading first and
   * then specifying overrides.
   */
  readonly textareaProps: {
    /** Ref to the underlying `<textarea>` element. */
    readonly ref: RefObject<HTMLTextAreaElement | null>;
    /** Current message text bound to the textarea. */
    readonly value: string;
    /** Change handler that updates message state and triggers auto-resize. */
    readonly onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
    /** Key handler that submits on Enter and allows Shift+Enter for newlines. */
    readonly onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
    /** Whether the textarea is disabled (prevents typing and submission). */
    readonly disabled: boolean;
  };
  /** Whether the current message is non-empty and the input is not disabled. */
  readonly canSubmit: boolean;
  /** Programmatically submit the current message. No-op if `canSubmit` is false. */
  readonly submit: () => void;
  /** Clear the message and reset textarea height. */
  readonly clear: () => void;
}

/**
 * Headless behavior hook for a self-resizing, Enter-to-submit textarea.
 *
 * Encapsulates the common behavior shared across all Stigmer composer
 * surfaces (session launcher, follow-up input, and future variants):
 *
 * - Auto-resizing textarea up to a configurable max height
 * - Enter to submit, Shift+Enter for newline
 * - Disabled state management
 * - Auto-focus when transitioning from disabled to enabled
 *
 * Platform builders who want custom composer UI use this hook directly.
 * The {@link SessionComposer} styled component uses it internally.
 *
 * @example
 * ```tsx
 * function CustomInput({ onSend }: { onSend: (msg: string) => void }) {
 *   const composer = useComposer({ onSubmit: onSend });
 *
 *   return (
 *     <div>
 *       <textarea {...composer.textareaProps} rows={2} />
 *       <button onClick={composer.submit} disabled={!composer.canSubmit}>
 *         Send
 *       </button>
 *     </div>
 *   );
 * }
 * ```
 */
export function useComposer({
  onSubmit,
  disabled = false,
  maxHeight = 240,
  autoFocusOnEnable = true,
  initialMessage,
}: UseComposerOptions): UseComposerReturn {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState(initialMessage ?? "");
  const prevDisabledRef = useRef(disabled);

  const canSubmit = message.trim().length > 0 && !disabled;

  useEffect(() => {
    if (autoFocusOnEnable && prevDisabledRef.current && !disabled) {
      textareaRef.current?.focus();
    }
    prevDisabledRef.current = disabled;
  }, [disabled, autoFocusOnEnable]);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [maxHeight]);

  // A starting message is sized like typed text, once, when it first draws.
  const startSized = useRef(false);
  useEffect(() => {
    if (startSized.current) return;
    startSized.current = true;
    if (initialMessage) resize();
  }, [initialMessage, resize]);

  const resetHeight = useCallback(() => {
    const el = textareaRef.current;
    if (el) el.style.height = "auto";
  }, []);

  // A message put in from outside (the handle's setMessage: a launcher
  // giving back a refused message) is sized like typed text once it draws.
  const sizePending = useRef(false);
  const replaceMessage = useCallback((value: string) => {
    sizePending.current = true;
    setMessage(value);
  }, []);
  useEffect(() => {
    if (!sizePending.current) return;
    sizePending.current = false;
    resize();
  }, [message, resize]);

  const clear = useCallback(() => {
    setMessage("");
    resetHeight();
  }, [resetHeight]);

  const submit = useCallback(() => {
    const trimmed = message.trim();
    if (!trimmed || disabled) return;
    onSubmit(trimmed);
    clear();
  }, [message, disabled, onSubmit, clear]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // An Enter that accepts an input-method candidate (isComposing, or
      // Safari's keyCode 229) belongs to the input method, not to sending
      // (stigmer/stigmer#4478).
      if (isImeComposition(e)) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        submit();
      }
    },
    [submit],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setMessage(e.target.value);
      resize();
    },
    [resize],
  );

  const textareaProps = {
    ref: textareaRef,
    value: message,
    onChange: handleChange,
    onKeyDown: handleKeyDown,
    disabled,
  } as const;

  return {
    message,
    setMessage: replaceMessage,
    textareaRef,
    textareaProps,
    canSubmit,
    submit,
    clear,
  };
}
