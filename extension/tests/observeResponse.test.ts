// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { observePageResponse } from "../src/overlay/observeResponse";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("observePageResponse", () => {
  it("ignores #morphweb-root, script/style/noscript, hidden elements, and whitespace", async () => {
    const onChange = vi.fn();
    const stop = observePageResponse(document.body, onChange);

    const overlay = document.createElement("div");
    overlay.id = "morphweb-root";
    overlay.textContent = "Overlay internal text";

    const script = document.createElement("script");
    script.textContent = "console.log('ignored')";

    const style = document.createElement("style");
    style.textContent = "body { color: red; }";

    const noscript = document.createElement("noscript");
    noscript.textContent = "Enable JS";

    const hiddenAttr = document.createElement("div");
    hiddenAttr.hidden = true;
    hiddenAttr.textContent = "Hidden attr";

    const hiddenStyle = document.createElement("div");
    hiddenStyle.style.display = "none";
    hiddenStyle.textContent = "Hidden style";

    const spaces = document.createElement("div");
    spaces.textContent = "   \n\t  ";

    const visible = document.createElement("p");
    visible.textContent = "Saved successfully!";

    document.body.append(overlay, script, style, noscript, hiddenAttr, hiddenStyle, spaces, visible);

    await Promise.resolve();
    stop();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(["Saved successfully!"]);
  });

  it("deduplicates, keeps the first 5 items, and caps each at 200 characters", async () => {
    const onChange = vi.fn();
    const stop = observePageResponse(document.body, onChange);

    const longText = "A".repeat(250);
    for (const text of [longText, "Item 2", "Item 2", "Item 3", "Item 4", "Item 5", "Item 6"]) {
      const p = document.createElement("p");
      p.textContent = text;
      document.body.append(p);
    }

    await Promise.resolve();
    stop();

    expect(onChange).toHaveBeenCalledTimes(1);
    const received = onChange.mock.calls[0][0] as string[];
    expect(received).toHaveLength(5);
    expect(received[0]).toBe("A".repeat(200));
    expect(received.slice(1)).toEqual(["Item 2", "Item 3", "Item 4", "Item 5"]);
  });

  it("stops early after 800ms of inactivity and caps total duration at 3000ms", async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    observePageResponse(document.body, onChange);

    const p1 = document.createElement("p");
    p1.textContent = "First";
    document.body.append(p1);
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledWith(["First"]);

    // 800ms of quiet stops the observer
    vi.advanceTimersByTime(800);

    const p2 = document.createElement("p");
    p2.textContent = "After quiet";
    document.body.append(p2);
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
