import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const toolRoot = path.resolve(__dirname, "..");
const cliPath = path.join(toolRoot, "scripts", "skill-sync.mjs");

async function makeWorkspace() {
  const root = path.join(tmpdir(), `skill-sync-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  await mkdir(home, { recursive: true });
  await mkdir(path.join(repo, "skills"), { recursive: true });
  const manifestPath = path.join(repo, "manifest.json");
  await writeFile(
    manifestPath,
    JSON.stringify(
      {
        version: 1,
        sourcePriority: ["codex", "claude", "agents"],
        targets: {
          codex: "~/.codex/skills",
          claude: "~/.claude/skills",
          agents: "~/.agents/skills",
        },
        skills: [{ name: "gsap-core", targets: ["codex", "claude", "agents"] }],
      },
      null,
      2,
    ),
  );

  return { root, home, repo, manifestPath };
}

async function writeSkill(home, target, name, files = {}) {
  const skillDir = path.join(home, target, "skills", name);
  await mkdir(skillDir, { recursive: true });
  await writeFile(path.join(skillDir, "SKILL.md"), files["SKILL.md"] ?? `# ${name}\n`);
  for (const [relativePath, content] of Object.entries(files)) {
    if (relativePath === "SKILL.md") continue;
    const filePath = path.join(skillDir, relativePath);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }
  return skillDir;
}

function runCli(args, options) {
  return spawnSync(process.execPath, [cliPath, ...args, "--manifest", options.manifestPath, "--home", options.home], {
    cwd: options.repo,
    encoding: "utf8",
  });
}

test("doctor validates manifest skills and reports missing SKILL.md", async () => {
  const workspace = await makeWorkspace();
  try {
    await mkdir(path.join(workspace.repo, "skills", "gsap-core"), { recursive: true });

    const result = runCli(["doctor"], workspace);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /missing SKILL\.md/);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("export copies the complete skill folder from codex first", async () => {
  const workspace = await makeWorkspace();
  try {
    await writeSkill(workspace.home, ".claude", "gsap-core", { "SKILL.md": "# Claude copy\n" });
    await writeSkill(workspace.home, ".codex", "gsap-core", {
      "SKILL.md": "# Codex copy\n",
      "scripts/run.mjs": "console.log('ok');\n",
    });

    const result = runCli(["export"], workspace);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /exported\s+gsap-core\s+codex/);
    assert.equal(await readFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "utf8"), "# Codex copy\n");
    assert.equal(await readFile(path.join(workspace.repo, "skills", "gsap-core", "scripts", "run.mjs"), "utf8"), "console.log('ok');\n");
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("install installs one repo skill to codex claude and agents", async () => {
  const workspace = await makeWorkspace();
  try {
    await mkdir(path.join(workspace.repo, "skills", "gsap-core"), { recursive: true });
    await writeFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "# Shared skill\n");

    const result = runCli(["install"], workspace);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /installed\s+gsap-core\s+codex/);
    assert.match(result.stdout, /installed\s+gsap-core\s+claude/);
    assert.match(result.stdout, /installed\s+gsap-core\s+agents/);
    assert.equal(await readFile(path.join(workspace.home, ".codex", "skills", "gsap-core", "SKILL.md"), "utf8"), "# Shared skill\n");
    assert.equal(await readFile(path.join(workspace.home, ".claude", "skills", "gsap-core", "SKILL.md"), "utf8"), "# Shared skill\n");
    assert.equal(await readFile(path.join(workspace.home, ".agents", "skills", "gsap-core", "SKILL.md"), "utf8"), "# Shared skill\n");
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("install skips different existing targets unless forced", async () => {
  const workspace = await makeWorkspace();
  try {
    await mkdir(path.join(workspace.repo, "skills", "gsap-core"), { recursive: true });
    await writeFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "# Repo skill\n");
    await writeSkill(workspace.home, ".codex", "gsap-core", { "SKILL.md": "# Local skill\n" });

    const result = runCli(["install"], workspace);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /different\s+gsap-core\s+codex/);
    assert.equal(await readFile(path.join(workspace.home, ".codex", "skills", "gsap-core", "SKILL.md"), "utf8"), "# Local skill\n");
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("install --force backs up and replaces different targets", async () => {
  const workspace = await makeWorkspace();
  try {
    await mkdir(path.join(workspace.repo, "skills", "gsap-core"), { recursive: true });
    await writeFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "# Repo skill\n");
    await writeSkill(workspace.home, ".codex", "gsap-core", { "SKILL.md": "# Local skill\n" });

    const result = runCli(["install", "--force"], workspace);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /backed_up\s+gsap-core\s+codex/);
    assert.match(result.stdout, /installed\s+gsap-core\s+codex/);
    assert.equal(await readFile(path.join(workspace.home, ".codex", "skills", "gsap-core", "SKILL.md"), "utf8"), "# Repo skill\n");
    const backups = path.join(workspace.repo, ".backups");
    assert.match(result.stdout, new RegExp(backups.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("diff reports same different and missing target states", async () => {
  const workspace = await makeWorkspace();
  try {
    await mkdir(path.join(workspace.repo, "skills", "gsap-core"), { recursive: true });
    await writeFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "# Repo skill\n");
    await writeSkill(workspace.home, ".codex", "gsap-core", { "SKILL.md": "# Repo skill\n" });
    await writeSkill(workspace.home, ".claude", "gsap-core", { "SKILL.md": "# Other skill\n" });

    const result = runCli(["diff"], workspace);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /same\s+gsap-core\s+codex/);
    assert.match(result.stdout, /different\s+gsap-core\s+claude/);
    assert.match(result.stdout, /missing\s+gsap-core\s+agents/);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("discover lists local skills missing from manifest", async () => {
  const workspace = await makeWorkspace();
  try {
    await writeSkill(workspace.home, ".codex", "new-skill");
    await writeSkill(workspace.home, ".claude", "gsap-core");

    const result = runCli(["discover"], workspace);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /available\s+new-skill\s+codex/);
    assert.doesNotMatch(result.stdout, /gsap-core/);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("export rejects skills that contain symlinks", async (t) => {
  const workspace = await makeWorkspace();
  try {
    const skillDir = await writeSkill(workspace.home, ".codex", "gsap-core");
    await import("node:fs/promises").then(({ symlink }) => symlink(path.join(skillDir, "SKILL.md"), path.join(skillDir, "linked.md")));

    const result = runCli(["export"], workspace);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /unsupported\s+gsap-core\s+codex/);
    assert.match(result.stdout, /symlink/);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("export skips symlink sources and falls back to the next source", async () => {
  const workspace = await makeWorkspace();
  try {
    const agentsSkill = await writeSkill(workspace.home, ".agents", "gsap-core", { "SKILL.md": "# Agents copy\n" });
    await mkdir(path.join(workspace.home, ".claude", "skills"), { recursive: true });
    await import("node:fs/promises").then(({ symlink }) => symlink(agentsSkill, path.join(workspace.home, ".claude", "skills", "gsap-core")));

    const result = runCli(["export"], workspace);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /exported\s+gsap-core\s+agents/);
    assert.equal(await readFile(path.join(workspace.repo, "skills", "gsap-core", "SKILL.md"), "utf8"), "# Agents copy\n");
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});
