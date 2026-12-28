import { usingKeyboard } from './focus'

// Native dialog focus restoration can leave a keyboard ring even after a tap.
export function restorePointerFocus(button: Element | null) {
  if (!usingKeyboard && button instanceof HTMLButtonElement && button === document.activeElement) {
    button.blur()
    button.focus({ preventScroll: true, focusVisible: false })
  }
}
