// Remembers recent messages per person, in data/history.json, so drafts have context.
import fs from "node:fs";
import path from "node:path";

const KEEP = 20; // messages kept per person

export function createHistory(file = "data/history.json") {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // first run: no file yet
  }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  const key = (name) => name.trim().toLowerCase();

  return {
    get: (name) => data[key(name)] ?? [],
    add(name, entry) {
      const list = (data[key(name)] ??= []);
      list.push({ ...entry, at: new Date().toISOString() });
      data[key(name)] = list.slice(-KEEP);
      save();
    },
    clear(name) {
      delete data[key(name)];
      save();
    },
  };
}
