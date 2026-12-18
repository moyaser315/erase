import { CoreError } from "@erase/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ErrorMessage } from "./ErrorMessage.tsx";
import { describeError } from "./errors.ts";

describe("describeError", () => {
  it("maps a CoreError code to plain English with an action", () => {
    expect(describeError(new CoreError("llm_unavailable", "x"))).toMatchObject({ title: expect.stringContaining("AI"), action: { kind: "start-ollama" } });
    expect(describeError(new CoreError("x_payment_required", "x")).message).toMatch(/plan/);
  });
  it("never shows raw error text for unknown errors", () => {
    const copy = describeError(new Error("ECONNRESET at /Users/someone/secret"));
    expect(JSON.stringify(copy)).not.toContain("secret");
  });
});

describe("ErrorMessage", () => {
  it("calls back with the action kind", () => {
    const onAction = vi.fn();
    render(
      <MemoryRouter>
        <ErrorMessage error={new CoreError("network_failed", "x")} onAction={onAction} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't connect");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onAction).toHaveBeenCalledWith("retry");
  });
});
