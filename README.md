# Navarch

> **Navarch** (NAV-ark): an admiral of ancient Greece. You command a fleet of agents.

## Stack

- **Tauri 2** (Rust core, WebView2)
- **SolidJS + TypeScript** frontend (Vite)
- Node sidecar hosting the **Claude Agent SDK**

## Develop

Prerequisites: Rust (MSVC toolchain), Node LTS, Visual Studio Build Tools with the
Windows SDK, WebView2, and a logged-in `claude` CLI.

```bash
npm install
npm run tauri dev     # run the app with hot reload
npm run typecheck     # TypeScript check
npm run tauri build   # release build + installer
```

## Layout

```
src/            SolidJS frontend
  core/         plugin-ready core: command registry, event bus, pane registry
  features/     built-in features; each registers itself into the core
src-tauri/      Rust core (Tauri)
```

Built-in features register commands, panes and event handlers the same way a
third-party plugin will later. No feature calls another directly.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
