#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  lstat,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultManifestPath = path.resolve(__dirname, "..", "manifest.json");
const ignoredNames = new Set([
  ".DS_Store",
  ".git",
  ".cache",
  ".session",
  ".sessions",
  ".state",
  "cache",
  "logs",
  "node_modules",
  "state",
]);

function parseArgs(argv) {
  const options = {
    command: argv[0],
    force: false,
    manifestPath: defaultManifestPath,
    home: homedir(),
  };

  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--force") {
      options.force = true;
    } else if (arg === "--manifest") {
      options.manifestPath = path.resolve(argv[index + 1] ?? "");
      index += 1;
    } else if (arg === "--home") {
      options.home = path.resolve(argv[index + 1] ?? "");
      index += 1;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }

  return options;
}

function printUsage() {
  console.log("Usage: node scripts/skill-sync.mjs <doctor|discover|export|install|diff|list> [--manifest manifest.json] [--home path] [--force]");
}

function expandHome(value, home) {
  if (value === "~") return home;
  if (value.startsWith("~/")) return path.join(home, value.slice(2));
  return value;
}

function isValidSkillName(name) {
  return typeof name === "string" && /^[A-Za-z0-9._-]+$/.test(name);
}

function shouldIgnore(name) {
  return ignoredNames.has(name) || name.endsWith(".log");
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function loadManifest(manifestPath) {
  const raw = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(raw);
  const manifestDir = path.dirname(manifestPath);
  validateManifestShape(manifest);
  return { manifest, manifestDir };
}

function validateManifestShape(manifest) {
  if (manifest.version !== 1) throw new Error("manifest version must be 1");
  if (!Array.isArray(manifest.sourcePriority)) throw new Error("manifest sourcePriority must be an array");
  if (!manifest.targets || typeof manifest.targets !== "object") throw new Error("manifest targets must be an object");
  if (!Array.isArray(manifest.skills)) throw new Error("manifest skills must be an array");

  const seen = new Set();
  for (const source of manifest.sourcePriority) {
    if (!manifest.targets[source]) throw new Error(`sourcePriority references unknown target: ${source}`);
  }

  for (const skill of manifest.skills) {
    if (!isValidSkillName(skill.name)) throw new Error(`invalid skill name: ${skill.name}`);
    if (seen.has(skill.name)) throw new Error(`duplicate skill name: ${skill.name}`);
    seen.add(skill.name);
    if (!Array.isArray(skill.targets)) throw new Error(`skill ${skill.name} targets must be an array`);
    for (const target of skill.targets) {
      if (!manifest.targets[target]) throw new Error(`skill ${skill.name} references unknown target: ${target}`);
    }
  }
}

function targetBase(manifest, key, home) {
  return expandHome(manifest.targets[key], home);
}

function localSkillPath(manifest, key, skillName, home) {
  return path.join(targetBase(manifest, key, home), skillName);
}

function repoSkillPath(manifestDir, skillName) {
  return path.join(manifestDir, "skills", skillName);
}

async function validateSkillFolder(skillPath) {
  let info;
  try {
    info = await lstat(skillPath);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("missing skill folder");
    throw error;
  }
  if (info.isSymbolicLink()) throw new Error("skill folder is a symlink");
  if (!info.isDirectory()) throw new Error("skill path is not a directory");
  const skillFilePath = path.join(skillPath, "SKILL.md");
  let skillFileInfo;
  try {
    skillFileInfo = await lstat(skillFilePath);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("missing SKILL.md");
    throw error;
  }
  if (skillFileInfo.isSymbolicLink()) throw new Error("SKILL.md is a symlink");
  if (!skillFileInfo.isFile()) throw new Error("missing SKILL.md");
}

async function findSourceSkill(manifest, skill, home) {
  for (const source of manifest.sourcePriority) {
    const skillPath = localSkillPath(manifest, source, skill.name, home);
    if (await exists(skillPath)) return { source, skillPath };
  }
  return null;
}

async function walkFiles(root, relativeDir = "") {
  const dirPath = path.join(root, relativeDir);
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (shouldIgnore(entry.name)) continue;
    const relativePath = path.join(relativeDir, entry.name);
    const entryPath = path.join(root, relativePath);
    const info = await lstat(entryPath);
    if (info.isSymbolicLink()) throw new Error(`symlink unsupported: ${relativePath}`);
    if (info.isDirectory()) {
      files.push(...(await walkFiles(root, relativePath)));
    } else if (info.isFile()) {
      files.push(relativePath);
    }
  }

  return files;
}

async function hashSkill(skillPath) {
  await validateSkillFolder(skillPath);
  const files = (await walkFiles(skillPath)).sort();
  const hash = createHash("sha256");
  for (const relativePath of files) {
    hash.update(relativePath);
    hash.update("\0");
    hash.update(await readFile(path.join(skillPath, relativePath)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function copySkillFolder(source, destination) {
  await validateSkillFolder(source);
  const files = await walkFiles(source);
  await mkdir(destination, { recursive: true });
  for (const relativePath of files) {
    const from = path.join(source, relativePath);
    const to = path.join(destination, relativePath);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}

async function replaceFolder(source, destination) {
  const tempPath = `${destination}.tmp-${process.pid}-${Date.now()}`;
  await rm(tempPath, { recursive: true, force: true });
  await copySkillFolder(source, tempPath);
  await rm(destination, { recursive: true, force: true });
  await mkdir(path.dirname(destination), { recursive: true });
  await rename(tempPath, destination);
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function doctor(options) {
  const { manifest, manifestDir } = await loadManifest(options.manifestPath);
  let failed = false;
  console.log(`ok manifest ${options.manifestPath}`);

  for (const [key, target] of Object.entries(manifest.targets)) {
    const expanded = expandHome(target, options.home);
    console.log(`${(await exists(expanded)) ? "ok" : "missing"} target ${key} ${expanded}`);
  }

  for (const skill of manifest.skills) {
    const skillPath = repoSkillPath(manifestDir, skill.name);
    try {
      await validateSkillFolder(skillPath);
      console.log(`ok ${skill.name} repo`);
    } catch (error) {
      failed = true;
      console.log(`missing ${skill.name} repo ${error.message}`);
    }
  }

  return failed ? 1 : 0;
}

async function discover(options) {
  const { manifest } = await loadManifest(options.manifestPath);
  const managed = new Set(manifest.skills.map((skill) => skill.name));
  const discovered = new Map();

  for (const source of manifest.sourcePriority) {
    const base = targetBase(manifest, source, options.home);
    if (!(await exists(base))) continue;
    const entries = await readdir(base, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || managed.has(entry.name) || !isValidSkillName(entry.name)) continue;
      const skillPath = path.join(base, entry.name);
      if (!(await exists(path.join(skillPath, "SKILL.md")))) continue;
      if (!discovered.has(entry.name)) discovered.set(entry.name, source);
    }
  }

  for (const [name, source] of [...discovered.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`available ${name} ${source}`);
  }
  if (discovered.size === 0) console.log("ok no unmanaged skills found");
  return 0;
}

async function exportSkills(options) {
  const { manifest, manifestDir } = await loadManifest(options.manifestPath);
  let failed = false;

  for (const skill of manifest.skills) {
    let exported = false;
    let lastUnsupported = null;

    for (const source of manifest.sourcePriority) {
      const skillPath = localSkillPath(manifest, source, skill.name, options.home);
      if (!(await exists(skillPath))) continue;

      try {
        await replaceFolder(skillPath, repoSkillPath(manifestDir, skill.name));
        console.log(`exported ${skill.name} ${source}`);
        exported = true;
        break;
      } catch (error) {
        lastUnsupported = { source, message: error.message };
      }
    }

    if (exported) continue;

    if (lastUnsupported) {
      failed = true;
      console.log(`unsupported ${skill.name} ${lastUnsupported.source} ${lastUnsupported.message}`);
      continue;
    }

    const found = await findSourceSkill(manifest, skill, options.home);
    if (!found) {
      failed = true;
      console.log(`missing ${skill.name} source`);
      continue;
    }
  }

  return failed ? 1 : 0;
}

async function installSkills(options) {
  const { manifest, manifestDir } = await loadManifest(options.manifestPath);
  const backupRoot = path.join(manifestDir, ".backups", timestamp());
  let failed = false;

  for (const skill of manifest.skills) {
    const source = repoSkillPath(manifestDir, skill.name);
    try {
      await validateSkillFolder(source);
    } catch (error) {
      failed = true;
      console.log(`missing ${skill.name} repo ${error.message}`);
      continue;
    }

    for (const target of skill.targets) {
      const destination = localSkillPath(manifest, target, skill.name, options.home);
      if (!(await exists(destination))) {
        await replaceFolder(source, destination);
        console.log(`installed ${skill.name} ${target}`);
        continue;
      }

      let sourceHash;
      let destinationHash;
      try {
        sourceHash = await hashSkill(source);
        destinationHash = await hashSkill(destination);
      } catch (error) {
        failed = true;
        console.log(`unsupported ${skill.name} ${target} ${error.message}`);
        continue;
      }

      if (sourceHash === destinationHash) {
        console.log(`same ${skill.name} ${target}`);
        continue;
      }

      if (!options.force) {
        failed = true;
        console.log(`different ${skill.name} ${target}`);
        continue;
      }

      const backupPath = path.join(backupRoot, target, skill.name);
      await replaceFolder(destination, backupPath);
      console.log(`backed_up ${skill.name} ${target} ${backupPath}`);
      await replaceFolder(source, destination);
      console.log(`installed ${skill.name} ${target}`);
    }
  }

  return failed ? 1 : 0;
}

async function diffSkills(options) {
  const { manifest, manifestDir } = await loadManifest(options.manifestPath);
  let failed = false;

  for (const skill of manifest.skills) {
    const source = repoSkillPath(manifestDir, skill.name);
    if (!(await exists(source))) {
      failed = true;
      console.log(`missing ${skill.name} repo`);
      continue;
    }

    let sourceHash;
    try {
      sourceHash = await hashSkill(source);
    } catch (error) {
      failed = true;
      console.log(`unsupported ${skill.name} repo ${error.message}`);
      continue;
    }

    for (const target of skill.targets) {
      const destination = localSkillPath(manifest, target, skill.name, options.home);
      if (!(await exists(destination))) {
        failed = true;
        console.log(`missing ${skill.name} ${target}`);
        continue;
      }

      try {
        const destinationHash = await hashSkill(destination);
        if (sourceHash === destinationHash) {
          console.log(`same ${skill.name} ${target}`);
        } else {
          failed = true;
          console.log(`different ${skill.name} ${target}`);
        }
      } catch (error) {
        failed = true;
        console.log(`unsupported ${skill.name} ${target} ${error.message}`);
      }
    }
  }

  return failed ? 1 : 0;
}

async function listSkills(options) {
  const { manifest, manifestDir } = await loadManifest(options.manifestPath);

  for (const skill of manifest.skills) {
    const repoStatus = (await exists(repoSkillPath(manifestDir, skill.name))) ? "repo" : "missing_repo";
    const targetStatuses = [];
    for (const target of skill.targets) {
      const installed = await exists(localSkillPath(manifest, target, skill.name, options.home));
      targetStatuses.push(`${target}:${installed ? "installed" : "missing"}`);
    }
    console.log(`${skill.name} ${repoStatus} ${targetStatuses.join(" ")}`);
  }

  return 0;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (!options.command) {
    printUsage();
    return 1;
  }

  if (options.command === "doctor") return doctor(options);
  if (options.command === "discover") return discover(options);
  if (options.command === "export") return exportSkills(options);
  if (options.command === "install") return installSkills(options);
  if (options.command === "diff") return diffSkills(options);
  if (options.command === "list") return listSkills(options);

  printUsage();
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((exitCode) => {
    process.exitCode = exitCode;
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
