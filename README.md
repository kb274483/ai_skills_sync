# AI Skills Sync

Zero-dependency Node.js CLI for syncing whitelisted AI skill folders through a private Git repository.

V1 only syncs skills. It does not sync commands, hooks, rules, agents, auth files, sessions, caches, history, SQLite databases, plugin state, or Git remotes.

## Layout

```txt
work/ai-skills-sync/
├── manifest.json
├── skills/
├── scripts/
│   └── skill-sync.mjs
└── tests/
    └── skill-sync.test.mjs
```

## Manifest

`manifest.json` controls source priority and install targets.

```json
{
  "version": 1,
  "sourcePriority": ["codex", "claude", "agents"],
  "targets": {
    "codex": "~/.codex/skills",
    "claude": "~/.claude/skills",
    "agents": "~/.agents/skills"
  },
  "skills": [
    {
      "name": "gsap-core",
      "targets": ["codex", "claude", "agents"]
    }
  ]
}
```

`agents` means `~/.agents/skills`, a portable Agent Skills location that some tools use as a shared skill source. Claude Code and Codex remain the primary targets here.

## Commands

Run commands from `work/ai-skills-sync/`.

```bash
node scripts/skill-sync.mjs doctor
node scripts/skill-sync.mjs discover
node scripts/skill-sync.mjs export
node scripts/skill-sync.mjs install
node scripts/skill-sync.mjs install --force
node scripts/skill-sync.mjs diff
node scripts/skill-sync.mjs list
```

Options:

```bash
--manifest path/to/manifest.json
--home path/to/test-home
--force
```

## Work Computer Flow

1. Install or update skills in Codex or Claude Code.
2. Run:

```bash
node scripts/skill-sync.mjs discover
```

3. Add wanted skill names to `manifest.json`.
4. Export the full skill folders into this repo:

```bash
node scripts/skill-sync.mjs export
```

5. Review, commit, and push with Git yourself.

The CLI does not run `git add`, `git commit`, `git pull`, or `git push`.

## Personal Computer Flow

1. Pull the private repository with Git yourself.
2. Check what will be installed:

```bash
node scripts/skill-sync.mjs doctor
node scripts/skill-sync.mjs diff
```

3. Install missing skills:

```bash
node scripts/skill-sync.mjs install
```

4. If a local target already exists and differs, install will skip it. Use this only when you intentionally want to replace the local copy:

```bash
node scripts/skill-sync.mjs install --force
```

`--force` backs up the existing skill folder to `.backups/<timestamp>/<target>/<skill-name>/` before replacing it.

## Copy Rules

`export` and `install` copy the whole skill folder, including files such as:

```txt
SKILL.md
scripts/
templates/
assets/
references/
examples/
```

Ignored entries:

```txt
.DS_Store
.git
.cache
.session
.sessions
.state
cache
logs
node_modules
state
*.log
```

Symlinks are rejected in V1.

During `export`, if an earlier source exists but is a symlink, the CLI skips that source and tries the next source in `sourcePriority`. During `install` and `diff`, existing target symlinks are reported as `unsupported` and are not overwritten.

## Validation

```bash
node --check scripts/skill-sync.mjs
node tests/skill-sync.test.mjs
```
