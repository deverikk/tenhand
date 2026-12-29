# Tenhand

> **Tenhand**: one developer, many hands. Run and supervise a crew of coding agents from one window.

## Stack

- **Tauri 2** (Rust core, WebView2)
- **SolidJS + TypeScript** frontend (Vite)
- A sidecar that hosts the **Claude Agent SDK**, compiled to a single exe with Bun

## Develop

Prerequisites: Rust (MSVC toolchain), Node 26, Bun, Visual Studio Build Tools with the
Windows SDK, WebView2, and Claude Code installed and logged in (`claude` on `PATH`).

```bash
npm install
npm install --prefix sidecar
npm run tauri dev     # build the sidecar, then run the app with hot reload
npm run typecheck     # TypeScript check
npm run tauri build   # release build + installer
npm run release       # the same, signed so installed copies can update to it
```

`npm run release` needs the private update key: set `TAURI_SIGNING_PRIVATE_KEY` to the path of the
key file, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to its password, empty if it has none. Installed
copies look for `latest.json` in the newest GitHub release.

The sidecar can also run on its own with Node: `npm start --prefix sidecar`, then send it
JSON commands, one per line, on stdin.

## Release

1. Raise the version with `npm version <new version> --no-git-tag-version`, add what changed to the top of
   `src/features/updates/releases.ts`, and merge that into `main`. Tenhand shows it after the update.
2. Run the **Release** workflow on GitHub. It runs the checks, signs the installer and makes a draft
   release.
3. Try the installer from the draft, then publish it. Installed copies find it within a few hours.

The workflow signs with the repository secret `TAURI_SIGNING_PRIVATE_KEY`, the contents of the private
update key.

## Layout

```
src/            SolidJS frontend
  core/         plugin-ready core: command registry, event bus, pane registry
  features/     built-in features; each registers itself into the core
src-tauri/      Rust core (Tauri); spawns the sidecar and forwards its events
sidecar/        agent host: JSON commands on stdin, JSON events on stdout
scripts/        release helpers
```

Built-in features register commands, panes and event handlers the same way a
third-party plugin will later. No feature calls another directly.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
