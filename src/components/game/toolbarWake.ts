/**
 * Whether a key press should wake the hidden playback toolbar (and a Tab be routed into
 * it). Only when the toolbar is hidden, actually mounted, and nothing modal is on top
 * (Haptics Controls, Options, confirmations, the outcome dialog keep priority). Screens
 * without a toolbar (e.g. the missing-video screen) never consume the key.
 */
export function shouldWakeToolbarOnKey({
  toolbarVisible,
  toolbarMounted,
  modalOpen,
}: {
  toolbarVisible: boolean;
  toolbarMounted: boolean;
  modalOpen: boolean;
}): boolean {
  return !toolbarVisible && toolbarMounted && !modalOpen;
}
