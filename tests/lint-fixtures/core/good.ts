// This file must PASS lint: the allowed way to do the same things.
import { Money, Rate } from "../../../packages/core/src/index.js";

export const amount = Money.parse("19,99");
export const tax = amount.multiply(Rate.parse("0.19"));
