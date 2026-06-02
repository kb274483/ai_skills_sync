# AI Skills Sync

Zero-dependency Node.js CLI for syncing whitelisted AI skill folders through a private Git repository.

V1 only syncs skills. It does not sync commands, hooks, rules, agents, auth files, sessions, caches, history, SQLite databases, plugin state, or Git remotes.

## Manifest

`manifest.json` controls which skills are synced, where they are exported from, and where they are installed.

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

Run commands from this project directory.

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

## What It Does

`export` copies the full folder for each skill listed in `manifest.json` into this repository's `skills/<skill-name>/` directory. It uses `sourcePriority` to choose the first valid local source.

`install` copies repository skills into the configured target directories. By default, it installs missing skills and skips targets that already exist with different content.

`discover` lists local skills that exist in configured source directories but are not yet managed by `manifest.json`.

The CLI does not run `git add`, `git commit`, `git pull`, or `git push`.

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

4. If a local target already exists and differs, `install` will skip it. Use this only when you intentionally want to replace the local copy:

```bash
node scripts/skill-sync.mjs install --force
```

`--force` backs up the existing skill folder to `.backups/<timestamp>/<target>/<skill-name>/` before replacing it.

## Status Output

Common status words:

```txt
available   Local skill exists but is not in manifest.json
exported    Skill was copied into this repository
installed   Skill was copied into a target directory
same        Repository and target content match
missing     Expected skill folder or target is missing
different   Repository and target content differ
backed_up   Existing target was backed up before replacement
unsupported Symlink or unsupported folder shape was found
```

`diff` exits with code `1` when it finds `missing`, `different`, or `unsupported`. That can be a normal status report, not necessarily a broken CLI.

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
