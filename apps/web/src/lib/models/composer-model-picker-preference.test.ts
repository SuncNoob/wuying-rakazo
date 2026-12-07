import { expect, it } from "vitest";
import { normalizeComposerModelPicker } from "./composer-model-picker-preference";

it("shows the model in the message box until it is switched off", () => {
  expect(normalizeComposerModelPicker(null)).toBe(true);
  expect(normalizeComposerModelPicker(undefined)).toBe(true);
  expect(normalizeComposerModelPicker("on")).toBe(true);
  expect(normalizeComposerModelPicker(" OFF ")).toBe(false);
});
