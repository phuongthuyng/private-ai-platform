import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Answer } from "@/components/answer";
import { Composer } from "@/components/composer";
import type { Me, Message } from "@/lib/types";
import { useChat } from "@/lib/use-chat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = { department: "Kinh doanh", readable_departments: [] as string[] } as Me;

function reply(...events: object[]) {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(text, { headers: { "X-Conversation-Id": "7", "X-Model": "m" } });
}

describe("useChat", () => {
  it("continues the same conversation with the next question", async () => {
    const fetch = vi.fn(async () => reply({ token: "Xin chào" }, { done: true }));
    vi.stubGlobal("fetch", fetch);
    const saved = vi.fn();
    const { result } = renderHook(() => useChat(null, saved));
    await act(() => result.current.send("Một", true));
    await act(() => result.current.send("Hai", false));

    const sent = fetch.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
    );
    expect(sent).toEqual([
      { message: "Một", conversation_id: null, use_documents: true, assistant: null },
      { message: "Hai", conversation_id: 7, use_documents: false, assistant: null },
    ]);
    expect(result.current.messages.map((m) => m.content)).toEqual([
      "Một",
      "Xin chào",
      "Hai",
      "Xin chào",
    ]);
    expect(saved).toHaveBeenLastCalledWith(7);
  });

  it("offers the question again when no answer came", async () => {
    vi.stubGlobal("fetch", async () => reply({ error: "model_unavailable" }));
    const saved = vi.fn();
    const { result } = renderHook(() => useChat(null, saved));
    await act(() => result.current.send("Một", true));
    expect(result.current.messages).toEqual([]);
    expect(result.current.error?.question).toBe("Một");
    expect(saved).not.toHaveBeenCalled();
  });

  it("explains a used-up quota", async () => {
    const detail = { code: "daily_limit_reached", resets_at: "2026-01-03T00:00:00+07:00" };
    vi.stubGlobal("fetch", async () => Response.json({ detail }, { status: 429 }));
    const { result } = renderHook(() => useChat(null, vi.fn()));
    await act(() => result.current.send("Một", true));
    expect(result.current.error?.text).toContain("hết số câu hỏi hôm nay");
  });
});

describe("Answer", () => {
  const show = (message: Partial<Message>) =>
    render(
      <Answer
        message={{ role: "assistant", content: "x", ...message }}
        phase={null}
        me={me}
        onOpenSources={() => {}}
      />,
    );

  it("never renders links, images or HTML from the model", () => {
    const { container } = show({
      content: "![x](https://evil.test/a) [bấm](https://evil.test) <script>alert(1)</script>",
    });
    expect(container.querySelector("a, img, script")).toBeNull();
    expect(screen.getByText(/bấm/)).toBeTruthy();
  });

  it("warns about numbers that are in no source", () => {
    show({ found: true, unverified_numbers: ["7"] });
    expect(screen.getByRole("alert").textContent).toContain("Con số 7");
  });

  it("says where it looked when nothing was found", () => {
    show({ found: false });
    expect(screen.getByText(/tài liệu của phòng Kinh doanh/)).toBeTruthy();
  });
});

describe("Composer", () => {
  it("sends with Enter, but not in the middle of a Vietnamese word", async () => {
    const send = vi.fn();
    render(
      <Composer
        me={me}
        busy={false}
        inputRef={createRef()}
        useDocuments
        onToggleDocuments={() => {}}
        onSend={send}
        onStop={() => {}}
      />,
    );
    const input = screen.getByLabelText("Câu hỏi");
    await userEvent.type(input, "Nghỉ phép");
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
    expect(send).not.toHaveBeenCalled();
    await userEvent.type(input, "{Shift>}{Enter}{/Shift}năm{Enter}");
    await waitFor(() => expect(send).toHaveBeenCalledWith("Nghỉ phép\nnăm"));
  });
});
