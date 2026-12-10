import assert from "node:assert";
import test from "node:test";
import { days } from "../src/index.js";

test("counts both ends", () => assert.equal(days("2027-01-11", "2027-01-15"), 5));
