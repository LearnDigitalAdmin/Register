import { test } from "node:test";
import assert from "node:assert/strict";
import { classesOfLevel, levelOf, streamsOfLevel } from "../shared/classLevels";

const levels = ["Grade 1", "Grade 6", "Grade 10"];
const classes = ["Grade 1A", "Grade 6A", "Grade 6B", "Grade 6C", "Grade 10", "Grade 10A"];

test("a stream belongs to its own level; Grade 10A is never Grade 1", () => {
  assert.equal(levelOf("Grade 6B", levels), "Grade 6");
  assert.equal(levelOf("Grade 10A", levels), "Grade 10");
  assert.equal(levelOf("Grade 1A", levels), "Grade 1");
  assert.equal(levelOf("Grade 6", levels), "Grade 6");
  assert.equal(levelOf("Form 4", levels), null);
  assert.equal(levelOf("Grade 61", levels), null);
});

test("classes under a level, streams only, and unstreamed levels list themselves", () => {
  assert.deepEqual(classesOfLevel("Grade 6", classes, levels), ["Grade 6A", "Grade 6B", "Grade 6C"]);
  assert.deepEqual(streamsOfLevel("Grade 10", classes, levels), ["Grade 10A"]);
  assert.deepEqual(classesOfLevel("Grade 10", classes, levels), ["Grade 10", "Grade 10A"]);
  assert.deepEqual(classesOfLevel("Grade 1", ["Grade 1"], ["Grade 1"]), ["Grade 1"]);
});
