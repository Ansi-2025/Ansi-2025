import assert from "node:assert/strict";
import test from "node:test";
import { isValidBrazilianPhone, normalizeBrazilianPhone } from "./phone.ts";

test("normalizes Brazilian phone numbers with formatting and country code", () => {
  assert.equal(normalizeBrazilianPhone("(41) 99999-1234"), "41999991234");
  assert.equal(normalizeBrazilianPhone("+55 41 99999-1234"), "41999991234");
  assert.equal(normalizeBrazilianPhone("041 99999-1234"), "41999991234");
  assert.equal(normalizeBrazilianPhone("+55 0 41 99999-1234"), "41999991234");
});

test("validates Brazilian mobile and landline numbers", () => {
  assert.equal(isValidBrazilianPhone("41999991234"), true);
  assert.equal(isValidBrazilianPhone("(41) 3333-1234"), true);
  assert.equal(isValidBrazilianPhone("041 99999-1234"), true);
  assert.equal(isValidBrazilianPhone("99999-1234"), false);
  assert.equal(isValidBrazilianPhone("123456789012"), false);
});
