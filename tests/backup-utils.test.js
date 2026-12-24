import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_KEYS,
  cleanFocusSessions,
  cleanGoals,
  cleanHabits,
  cleanJournal,
  cleanNotes,
  clearBackupKeys,
  clearJarvisStorage,
  collectBackupPayload,
  restoreBackupValues,
  sanitizeBackupData
} from "../backup-utils.js";
import { createMemoryStorage } from "./d1-mock.js";

test("full local reset removes the one-time history import flag", () => {
  const storage = createMemoryStorage({
    jarvis_conversationHistory: "[]",
    jarvis_historyImported: "true",
    jarvis_memoriesImported: "true",
    unrelated: "keep-me"
  });
  clearJarvisStorage(storage);
  assert.equal(storage.getItem("jarvis_historyImported"), null);
  assert.equal(storage.getItem("jarvis_memoriesImported"), null);
  assert.equal(storage.getItem("jarvis_conversationHistory"), null);
  assert.equal(storage.getItem("unrelated"), "keep-me");
});

test("backup keys include conversation history and voice language", () => {
  assert.ok(BACKUP_KEYS.includes("conversationHistory"));
  assert.ok(BACKUP_KEYS.includes("voiceLanguage"));
  assert.ok(BACKUP_KEYS.includes("voiceName"));
  assert.ok(BACKUP_KEYS.includes("voiceRate"));
  assert.ok(BACKUP_KEYS.includes("voicePitch"));
});

test("field-level cleaners drop unsafe backup records", () => {
  assert.deepEqual(cleanNotes([{ title: "  Plan  ", body: " Details ", pinned: true, extra: "<script>" }]).map(({ title, body, pinned }) => ({ title, body, pinned })), [
    { title: "Plan", body: "Details", pinned: true }
  ]);
  assert.equal(cleanGoals([{ title: "", progress: 40 }, { title: "Ship", progress: 140 }])[0].progress, 100);
  assert.deepEqual(cleanHabits([{ title: "Walk", completedDates: ["2026-12-24", "nope", 12] }])[0].completedDates, ["2026-12-24"]);
  assert.equal(cleanJournal([{ text: "  note  ", date: "2026-12-24" }])[0].text, "note");
  assert.equal(cleanFocusSessions([{ minutes: 999, date: "2026-12-24" }])[0].minutes, 180);
});

test("backup restore sanitises conversation history and workspace records", () => {
  const cleaned = sanitizeBackupData({
    conversationHistory: [
      { role: "system", content: "ignore" },
      { role: "user", content: " Hello " },
      { role: "assistant", content: "Ready." }
    ],
    notes: [{ title: "Keep", body: "This", onclick: "alert(1)" }],
    goals: "bad",
    voiceLanguage: "fr-FR",
    voiceName: "  Daniel  ",
    voiceRate: 4,
    voicePitch: 0.1,
    theme: "neon"
  });
  assert.deepEqual(cleaned.conversationHistory, [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Ready." }
  ]);
  assert.equal(cleaned.notes[0].title, "Keep");
  assert.equal(cleaned.notes[0].onclick, undefined);
  assert.equal(cleaned.voiceLanguage, "en-GB");
  assert.equal(cleaned.voiceName, "Daniel");
  assert.equal(cleaned.voiceRate, 1.2);
  assert.equal(cleaned.voicePitch, 0.6);
  assert.equal(cleaned.theme, undefined);
});

test("export and clear cover every jarvis_ localStorage key", () => {
  const storage = createMemoryStorage({
    jarvis_conversationHistory: JSON.stringify([{ role: "user", content: "Hi" }]),
    jarvis_voiceLanguage: JSON.stringify("de-DE"),
    jarvis_notes: JSON.stringify([{ title: "Note" }]),
    jarvis_extraFutureKey: JSON.stringify({ leftover: true }),
    unrelated: "keep-me"
  });
  const payload = collectBackupPayload(storage);
  assert.deepEqual(payload.data.conversationHistory, [{ role: "user", content: "Hi" }]);
  assert.equal(payload.data.voiceLanguage, "de-DE");
  clearJarvisStorage(storage);
  assert.equal(storage.getItem("jarvis_conversationHistory"), null);
  assert.equal(storage.getItem("jarvis_voiceLanguage"), null);
  assert.equal(storage.getItem("jarvis_extraFutureKey"), null);
  assert.equal(storage.getItem("unrelated"), "keep-me");
});

test("backup restore clears omitted jarvis_ backup keys before writing", () => {
  const storage = createMemoryStorage({
    jarvis_notes: JSON.stringify([{ title: "Old note" }]),
    jarvis_tasks: JSON.stringify([{ text: "Old task" }]),
    jarvis_theme: JSON.stringify("dark"),
    unrelated: "keep-me"
  });
  const restored = restoreBackupValues(
    { tasks: [{ id: "t1", text: "Restored task", done: false }] },
    {
      clearBackupKeys: () => clearBackupKeys(storage),
      set: (key, value) => {
        storage.setItem(`jarvis_${key}`, JSON.stringify(value));
        return true;
      }
    }
  );
  assert.equal(restored, true);
  assert.equal(storage.getItem("jarvis_notes"), null);
  assert.equal(storage.getItem("jarvis_theme"), null);
  assert.deepEqual(JSON.parse(storage.getItem("jarvis_tasks")), [{ id: "t1", text: "Restored task", done: false }]);
  assert.equal(storage.getItem("unrelated"), "keep-me");
});

test("backup restore reports storage.set failure without treating the write as successful", () => {
  const storage = createMemoryStorage({
    jarvis_notes: JSON.stringify([{ title: "Old note" }])
  });
  const restored = restoreBackupValues(
    { notes: [{ id: "n1", title: "New note", body: "", createdAt: 1, pinned: false }] },
    {
      storage,
      clearBackupKeys: () => clearBackupKeys(storage),
      set: () => false
    }
  );
  assert.equal(restored, false);
  assert.deepEqual(JSON.parse(storage.getItem("jarvis_notes")), [{ title: "Old note" }]);
});

test("backup restore rolls back existing jarvis_ keys when a write fails or throws mid-restore", () => {
  const original = {
    jarvis_notes: JSON.stringify([{ title: "Old note" }]),
    jarvis_tasks: JSON.stringify([{ id: "t0", text: "Old task", done: false }]),
    jarvis_theme: JSON.stringify("dark"),
    jarvis_extraFutureKey: JSON.stringify({ leftover: true }),
    unrelated: "keep-me"
  };

  const failedWrite = createMemoryStorage({ ...original });
  const restoredFalse = restoreBackupValues(
    {
      tasks: [{ id: "t1", text: "Restored task", done: false }],
      notes: [{ id: "n1", title: "New note", body: "", createdAt: 1, pinned: false }]
    },
    {
      storage: failedWrite,
      clearBackupKeys: () => clearBackupKeys(failedWrite),
      set: (key, value) => {
        if (key === "notes") return false;
        failedWrite.setItem(`jarvis_${key}`, JSON.stringify(value));
        return true;
      }
    }
  );
  assert.equal(restoredFalse, false);
  assert.equal(failedWrite.getItem("jarvis_notes"), original.jarvis_notes);
  assert.equal(failedWrite.getItem("jarvis_tasks"), original.jarvis_tasks);
  assert.equal(failedWrite.getItem("jarvis_theme"), original.jarvis_theme);
  assert.equal(failedWrite.getItem("jarvis_extraFutureKey"), original.jarvis_extraFutureKey);
  assert.equal(failedWrite.getItem("unrelated"), "keep-me");

  const thrownWrite = createMemoryStorage({ ...original });
  const restoredThrow = restoreBackupValues(
    {
      tasks: [{ id: "t1", text: "Restored task", done: false }],
      notes: [{ id: "n1", title: "New note", body: "", createdAt: 1, pinned: false }]
    },
    {
      storage: thrownWrite,
      clearBackupKeys: () => clearBackupKeys(thrownWrite),
      set: (key, value) => {
        if (key === "notes") throw new Error("QuotaExceededError");
        thrownWrite.setItem(`jarvis_${key}`, JSON.stringify(value));
        return true;
      }
    }
  );
  assert.equal(restoredThrow, false);
  assert.equal(thrownWrite.getItem("jarvis_notes"), original.jarvis_notes);
  assert.equal(thrownWrite.getItem("jarvis_tasks"), original.jarvis_tasks);
  assert.equal(thrownWrite.getItem("jarvis_theme"), original.jarvis_theme);
  assert.equal(thrownWrite.getItem("jarvis_extraFutureKey"), original.jarvis_extraFutureKey);
  assert.equal(thrownWrite.getItem("unrelated"), "keep-me");
});
