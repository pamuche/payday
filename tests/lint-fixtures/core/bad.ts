// This file must FAIL lint: it breaks every core rule once. Checked by tests/lint/guards.test.ts.
import { readFileSync } from "node:fs";
import pg from "pg";

export const amount = 19.99;
export const total = Math.round(amount * 100);
export const parsed = parseFloat("1.5");
export const now = Date.now();
export const today = new Date();
export const file = readFileSync;
export const driver = pg;
