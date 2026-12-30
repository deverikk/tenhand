# Building an extension

An extension is a folder with a `tenhand-extension.json` in it. It can add panes, commands, menu items, sidebar sections, settings, color themes, file icons and an activity bar icon to Tenhand.

It runs in a sandbox: it has no access to your files, the network or Tenhand itself, except through the `tenhand` object described here. Everything sensitive asks you first.

## Start

1. Open **Extensions** in the activity bar and choose **+**, then **Make a new one…**.
2. Open its folder in your editor. `tenhand.d.ts` describes everything an extension can use, so the editor completes and checks it.
3. Save a file and the extension reloads by itself. Its messages and errors are on its page under **Messages**.

An extension from elsewhere is loaded with **Load a folder you're working on…**.

## The files

| File                     | What it is for                                                         |
| ------------------------ | ---------------------------------------------------------------------- |
| `tenhand-extension.json` | What it is called, what it adds and what it may ask for                |
| the `main` script        | Runs unseen while the extension is on. Commands and events belong here |
| the page of each pane    | An HTML page. It runs while its pane is open                           |

There is no build step. Scripts can be split into modules and imported with a relative path. To use TypeScript or a framework, build to plain files first and point the extension at those. Everything has to come from the folder: a page can't load scripts, fonts or pictures from the internet.

## tenhand-extension.json

```json
{
  "id": "acme.tickets",
  "name": "Acme tickets",
  "version": "0.1.0",
  "tenhand": 1,
  "description": "Your tickets next to your chat.",
  "author": "Acme",
  "icon": "icon.svg",
  "main": "main.js",
  "permissions": {
    "sessions.start": "To start work on a ticket"
  },
  "network": {
    "https://tickets.example.com": "To load your tickets"
  },
  "adds": {
    "panes": [{ "id": "list", "title": "Tickets", "page": "list.html", "place": "right" }],
    "commands": [
      { "id": "refresh", "title": "Refresh tickets", "shortcut": "Ctrl+Alt+T" },
      { "id": "open", "title": "Start from a ticket", "palette": false }
    ],
    "menus": { "session": [{ "command": "refresh", "title": "Refresh tickets" }] },
    "activityBar": { "title": "Tickets", "pane": "list" },
    "sidebar": [{ "id": "mine", "title": "My tickets", "command": "open" }],
    "settings": [
      { "id": "project", "label": "Project", "type": "text", "default": "WEB" },
      { "id": "token", "label": "API key", "type": "key" }
    ]
  }
}
```

- `tenhand` is the version of these tools the extension was made for. It is 1 now.
- `id` can't change later. Small letters, numbers, dashes and dots.
- `place` is `right`, `bottom` or `center`.
- `menus` can have `session`, `chat` and `card`. The command gets `{ sessionId }`, and for a card `{ taskId, sessionId }`.
- A `sidebar` section lists rows. With a `page` it shows that page instead, at the foot of the sidebar with nothing around it. It is hidden until the main script calls `tenhand.sidebar.resize("id", 60)`. Give the page's `body` a `background: none` to see the sidebar through it.
- `activityBar` opens a `pane` or runs a `command`.
- `themes` are described under [Themes](#themes). An extension with only themes or file icons needs no `main`.
- `fileIcons` are described under [File icons](#file-icons).
- `messageBox` is described under [The message box](#the-message-box).
- A setting is `text`, `switch`, `choice` (with `options`) or `key`.
- `"palette": false` keeps a command out of the command palette.

## Themes

A theme is only a list of colors, so it needs no script and no permission. You choose it in **Settings › Appearance**.

```json
"themes": [
  {
    "id": "midnight",
    "title": "Midnight",
    "base": "dark",
    "colors": {
      "background": "#0f1424",
      "surface": "#171e33",
      "text": "#e6eaf5",
      "mutedText": "#9aa5c0",
      "accent": "#8fb4ff",
      "syntaxString": "#a8d8a0"
    }
  }
]
```

- `base` is `light` or `dark`. It decides shadows, scrollbars and every color that is left out.
- The first five colors are needed. A color is `#rgb` or `#rrggbb`.
- Others are `sunken`, `codeBackground`, `faintText`, `button`, `buttonText`, `danger`, `added` and `merged`.
- Code has `syntaxKeyword`, `syntaxString`, `syntaxNumber`, `syntaxTitle`, `syntaxType`, `syntaxAttribute` and `syntaxComment`.
- The terminal has `terminalBlack`, `terminalRed`, `terminalGreen`, `terminalYellow`, `terminalBlue`, `terminalMagenta`, `terminalCyan`, `terminalWhite`, and each of them as `terminalBrightRed` and so on.
- Tenhand refuses a theme whose text is too close to what is behind it, and says which colors.

## File icons

Pictures from the extension's folder for the files and folders in Files, changes and mentions. You choose a set in **Settings › Appearance**. They need no script and no permission.

```json
"fileIcons": [
  {
    "id": "quiet",
    "title": "Quiet icons",
    "file": "icons/file.svg",
    "folder": "icons/folder.svg",
    "folderOpen": "icons/folder-open.svg",
    "names": { "package.json": "icons/npm.svg" },
    "extensions": { "ts": "icons/ts.svg", "test.ts": "icons/test.svg" },
    "folders": { "src": "icons/src.svg" }
  }
]
```

- Everything but `id` and `title` can be left out. Where a set has no picture, Tenhand's own icon stays.
- A whole name goes before an ending, and `test.ts` before `ts`. Small and capital letters are the same.
- Pictures are drawn at 16 by 16 pixels, on light and dark backgrounds.
- A window of its own shows Tenhand's icons.

## Permissions

Each one needs a reason in your own words, which is shown when it is asked for. The question comes the first time the extension uses it, and the call waits for the answer. When the answer is no, the call fails with `error.code === "notAllowed"`.

| Permission         | What it allows                                                   |
| ------------------ | ---------------------------------------------------------------- |
| `sessions.read`    | List sessions, show one, and hear when one starts, ends or waits |
| `sessions.start`   | Write a message in a new session, or start one                   |
| `chats.read`       | Read what was said in a session                                  |
| `board.read`       | List the tasks on the board                                      |
| `board.write`      | Add a task to the board                                          |
| `project.read`     | Know which project is open                                       |
| `files.read`       | List and read the open project's files that git knows            |
| `links.open`       | Open a web page in the browser                                   |
| `notifications`    | Show notifications                                               |
| `messageBox.read`  | Read what you write to Claude, and underline words in it         |
| `messageBox.write` | Change what you write. It can't send it                          |
| `messageBox.draw`  | Draw over the message box and shake it                           |

Events don't ask: they stay silent until their permission is given. Use a call that needs it first, or `tenhand.permissions.request`.

## The message box

`tenhand.messageBox` works with the box you write to Claude in. This underlines words and offers corrections on a right-click:

```json
"permissions": { "messageBox.read": "To check your spelling" },
"adds": {
  "messageBox": { "spelling": true },
  "commands": [{ "id": "learn", "title": "Add to dictionary", "palette": false }]
}
```

```js
const check = async (box) => {
  if (!box) return;
  const marks = [...box.text.matchAll(/recieve/g)].map(({ 0: word, index }) => ({
    start: index,
    end: index + word.length,
    choices: ["receive"],
    actions: [{ title: "Add to dictionary", command: "learn", args: word }],
  }));
  await tenhand.messageBox.mark(marks, box.version);
};
tenhand.on("messageBox.changed", check);
await check(await tenhand.messageBox.text());
```

- `"spelling": true` turns off the browser's own spelling check while the extension may read the box.
- Tenhand puts in the correction you choose, so this needs no `messageBox.write`.
- Marks follow their words while you type elsewhere, and go when you change them.

To draw over the box, give `messageBox` a `page` and call `tenhand.messageBox.show()` in the main script. The page gets `messageBox.typed` with the caret's place, and how many letters came and went, but never the text.

- It covers the text and 64 pixels above it, not the buttons below. It can't be clicked. Give its `body` a `background: none`.
- It is hidden while Claude asks something, while a menu of the box is open and with **Reduce motion** on.
- `tenhand.messageBox.shake(2)` moves the box for a moment.

A session in a window of its own has none of this.

## Talking to a web address

List the address under `network`, without a path, then use `tenhand.fetch`. Tenhand sends the request, so CORS doesn't get in the way. The page's own `fetch` reaches nothing.

```js
const reply = await tenhand.fetch("https://tickets.example.com/api/mine", {
  auth: { key: "token" },
});
if (!reply.ok) throw new Error(`The server answered ${reply.status}`);
const tickets = await reply.json();
```

`token` is the setting of the type `key`. You type it on the extension's page, Windows keeps it, and Tenhand puts it in the request. The extension never sees it.

- `auth: { key: "token" }` sends it as a bearer token.
- `auth: { key: "token", user: "me@example.com" }` sends it as a password.
- `{{key:token}}` in a header or a text body becomes the key.

Addresses need https, except `http://localhost` and `http://127.0.0.1`.

## An example

`main.js` fills the sidebar and starts a session from a ticket:

```js
let tickets = [];

async function refresh() {
  const { project } = await tenhand.settings.all();
  const reply = await tenhand.fetch(`https://tickets.example.com/api/mine?project=${project}`, {
    auth: { key: "token" },
  });
  tickets = await reply.json();
  await tenhand.sidebar.set(
    "mine",
    tickets.map((ticket) => ({ id: ticket.id, title: ticket.title, note: ticket.status, args: ticket.id })),
  );
}

tenhand.commands.on("refresh", refresh);
tenhand.commands.on("open", async (id) => {
  const ticket = tickets.find((one) => one.id === id);
  const answer = await tenhand.dialogs.show({
    title: ticket.title,
    text: ticket.description,
    fields: [{ id: "extra", label: "Anything to add?", type: "longText" }],
    action: "Start",
  });
  if (answer) await tenhand.sessions.start(`${ticket.title}\n\n${ticket.description}\n\n${answer.extra}`);
});
tenhand.on("settings", refresh);

await refresh();
```

## Good to know

- A pane and the main script are separate pages. They talk with `tenhand.send` and `tenhand.on("message")`, and share what is in `tenhand.storage`. The browser's own storage isn't available.
- Dialogs and panes only open for a minute after you chose something in the extension, so it can't interrupt you.
- Use the `--th-` variables for colors and fonts, such as `var(--th-text-2)`. They follow the theme. Plain headings, buttons and fields already look like Tenhand.
- `sessions.draft` puts a message in the box for you to send. `sessions.start` sends it at once, with the project's own permission settings.
- Panes can't move into a window of their own.

## Sharing one

Push the folder to GitHub and give others the link, or send them a .zip. The repository can be private: it opens for everyone whose GitHub account in Tenhand can see it, and so do its updates. They see what it adds and what it may ask for before it runs. Raise `version` for each change you share: that is how others get the update.
