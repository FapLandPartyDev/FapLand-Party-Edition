import React from "react";
import { useSfwMode } from "../../hooks/useSfwMode";
import { abbreviateNsfwText } from "../../utils/sfwText";
import { getConverterShortcutGroups } from "./shortcuts";

type HotkeyOverlayProps = {
  visible: boolean;
  filter?: string;
};

export const HotkeyOverlay: React.FC<HotkeyOverlayProps> = ({ visible, filter = "" }) => {
  const sfwMode = useSfwMode();
  if (!visible) return null;

  const words = filter.trim().toLowerCase().split(/\s+/);
  const groups = getConverterShortcutGroups()
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((item) => {
        const text = [
          item.category,
          item.keysLabel,
          item.keysLabel.replaceAll(" ", ""),
          item.keysLabel.replace("Ctrl/Cmd", "Ctrl"),
          item.keysLabel.replace("Ctrl/Cmd", "Cmd"),
          abbreviateNsfwText(item.description, sfwMode),
        ]
          .join(" ")
          .toLowerCase();
        return words.every((word) =>
          /\+[a-z0-9]$/.test(word) ? text.split(" ").includes(word) : text.includes(word)
        );
      }),
    }))
    .filter((group) => group.shortcuts.length);
  if (!groups.length) return <p role="status">No matching shortcuts. Try “frame” or “cut”.</p>;
  return (
    <section aria-label="Keyboard Shortcuts" className="cut-keys">
      <div>
        {groups.map((group) => (
          <div key={group.category}>
            <p>{group.category}</p>
            <div>
              {group.shortcuts.map((shortcut) => (
                <div key={shortcut.id}>
                  <kbd>{shortcut.keysLabel}</kbd>
                  <span>{abbreviateNsfwText(shortcut.description, sfwMode)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

HotkeyOverlay.displayName = "HotkeyOverlay";
