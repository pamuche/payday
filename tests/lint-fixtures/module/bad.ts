// This file must FAIL lint: a module reaching into internals and the database directly.
import { DatabaseSync } from "node:sqlite";
import { TenantRepo } from "@payday/db/src/repo.js";

export const x = [DatabaseSync, TenantRepo];
