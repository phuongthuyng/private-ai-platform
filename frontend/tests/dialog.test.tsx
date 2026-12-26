import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it } from "vitest";
import { Dialog, Field } from "@/components/ui";

// jsdom has no modal dialogs.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

it("starts in the first field, not on the close button", () => {
  render(
    <Dialog title="Thêm" onClose={() => {}}>
      <Field label="Tên" />
    </Dialog>,
  );
  expect(document.activeElement).toBe(screen.getByLabelText("Tên"));
});
