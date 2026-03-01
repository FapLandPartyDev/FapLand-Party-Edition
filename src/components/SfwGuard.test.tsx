import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSfwPromptLayout, SfwGuard, SfwInlineReveal } from "./SfwGuard";

const mocks = vi.hoisted(() => ({
  sfwEnabled: true,
}));

vi.mock("../hooks/useSfwMode", () => ({
  useSfwModeState: () => ({
    enabled: mocks.sfwEnabled,
    resolved: true,
  }),
}));

describe("SfwGuard", () => {
  afterEach(() => {
    mocks.sfwEnabled = true;
    cleanup();
  });

  it("reveals guarded media only after confirming the internal prompt", () => {
    render(
      <SfwGuard>
        <div>Hidden media</div>
      </SfwGuard>
    );

    expect(screen.queryByText("Hidden media")).toBeNull();
    expect(screen.getByText("Safe Mode Enabled")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Show media once" }));

    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("Show this media anyway?")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));

    expect(screen.getByText("Hidden media")).toBeDefined();
    expect(screen.queryByText("Safe Mode Enabled")).toBeNull();
  });

  it("does not persist the reveal across a remount", () => {
    const view = render(
      <SfwGuard>
        <div>Hidden media</div>
      </SfwGuard>
    );

    fireEvent.click(screen.getByRole("button", { name: "Show media once" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));
    expect(screen.getByText("Hidden media")).toBeDefined();

    view.unmount();

    render(
      <SfwGuard>
        <div>Hidden media</div>
      </SfwGuard>
    );

    expect(screen.queryByText("Hidden media")).toBeNull();
    expect(screen.getByText("Safe Mode Enabled")).toBeDefined();
  });
});

describe("SfwGuard compact layout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("uses a compact cover in small thumbnails and still requires confirmation", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 320,
      height: 180,
      top: 0,
      left: 0,
      right: 320,
      bottom: 180,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    render(
      <SfwGuard>
        <div>Hidden media</div>
      </SfwGuard>
    );

    expect(screen.getByText("Preview hidden")).toBeDefined();
    expect(screen.queryByText("Safe Mode Enabled")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show once" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.queryByText("Hidden media")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));
    expect(screen.getByText("Hidden media")).toBeDefined();
  });
});

describe("resolveSfwPromptLayout", () => {
  it("picks a layout for the available space", () => {
    expect(resolveSfwPromptLayout(0, 0)).toBe("roomy");
    expect(resolveSfwPromptLayout(80, 45)).toBe("tiny");
    expect(resolveSfwPromptLayout(420, 236)).toBe("compact");
    expect(resolveSfwPromptLayout(1280, 720)).toBe("roomy");
  });
});

describe("SfwGuard embedded cover", () => {
  afterEach(() => cleanup());

  it("does not create a blocking layer above sibling card badges", () => {
    const { container } = render(
      <SfwGuard>
        <div>Hidden media</div>
      </SfwGuard>
    );
    const cover = container.querySelector('[data-sfw-cover="embedded"]');
    expect(cover).not.toBeNull();
    expect(cover?.className).toContain("pointer-events-none");
    expect(cover?.className).not.toContain("z-[60]");
  });
});

describe("SfwRevealDialog focus handling", () => {
  afterEach(() => cleanup());

  it("focuses Cancel, traps Tab, cancels on Escape and returns focus to the opener", () => {
    const onConfirm = vi.fn();
    render(<SfwInlineReveal onConfirm={onConfirm} />);

    const opener = screen.getByRole("button", { name: "Show once" });
    opener.focus();
    fireEvent.click(opener);

    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Show Once" });
    expect(document.activeElement).toBe(cancel);

    confirm.focus();
    fireEvent.keyDown(confirm, { key: "Tab" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
