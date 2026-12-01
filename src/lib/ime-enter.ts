/** The parts of a native `KeyboardEvent` that tell whether an input method editor (IME) is composing text. */
export type CompositionKeyEvent = { isComposing: boolean; keyCode: number };

/**
 * True when a key press belongs to IME composition (Japanese, Chinese, Korean and similar input), where Enter confirms
 * a conversion candidate rather than submitting. Safari can deliver the confirming Enter after composition has ended,
 * with `isComposing` already false, so `keyCode` 229 (the IME "process key") is checked as well.
 */
export function isImeComposing(event: CompositionKeyEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
