<h1><img src="docs/assets/logo.svg" alt="" width="48" height="48" align="absmiddle"> Foresight Reborn</h1>

Foresight Reborn makes empty workspaces immediately useful by opening the Activities overview automatically, keeping your apps and search ready for whatever comes next.

On an empty workspace, Activities takes the place of the desktop. It stays open until you open a window or switch to an occupied workspace. Closing the last window brings Activities back. The extension responds to window and workspace events and requires no configuration.

Press **Super** to open the app grid from the desktop or Activities. You can switch workspaces with the grid open. Press **Super** again or **Escape** to close it. Where you land depends on the current workspace.

| Current workspace | After closing the app grid |
| ----------------- | -------------------------- |
| Empty             | Activities                 |
| Occupied          | Desktop                    |

During search, **Escape** clears the query first and returns to the view where you started typing. **Super** dismisses search and the grid in one step.

## Why Foresight Reborn?

Foresight Reborn began as a response to long waits for important fixes in the original Foresight extension. It takes the original's useful idea further with more responsive maintenance and a smoother, more reliable experience:

- The overview zoom follows your touchpad swipe, keyboard switch, or scroll over the Activities button. Reversing a swipe reverses the zoom.
- More reliable behavior across multiple monitors and primary-only workspaces.
- Correct overview behavior when launching apps with keyboard shortcuts.
- Better handling of splash screens, updaters, and other temporary windows.
- A smoother transition to the overview after closing the last window.
- Fewer unexpected overview changes when switching workspaces quickly.

## Installation

The recommended installation method is through the [Extension Manager](https://flathub.org/apps/com.mattjakeman.ExtensionManager) app. Open its **Browse** tab, search for **Foresight Reborn**, and select **Install**.

Alternatively, install it directly from the GNOME Extensions website:

<a href="https://extensions.gnome.org/extension/10389/foresight-reborn/">
  <img src="docs/assets/ego.svg" alt="Download from extensions.gnome.org" width="210" height="60">
</a>

### Install from source

Foresight Reborn supports GNOME Shell 51 only. Before installing, make sure the following tools are available:

- Bun 1.5.0 (the version pinned in `package.json`)
- The `gnome-extensions` command-line tool, usually provided by your distribution's GNOME Shell package

Clone the repository, install the development dependencies, and build and install the extension:

```bash
git clone https://github.com/gabrielpalassi/ForesightReborn.git
cd ForesightReborn
bun install --frozen-lockfile
bun run all
gnome-extensions enable foresight-reborn@gabrielpalassi.github.io
```

`bun run all` creates the extension archive in `dist/` and installs it for the current user. You can also enable **Foresight Reborn** using the Extensions or Extension Manager application.

If GNOME Shell does not detect the extension immediately, log out and back in, then run the enable command again. To update an existing source installation:

```bash
git pull
bun install --frozen-lockfile
bun run all
gnome-extensions enable foresight-reborn@gabrielpalassi.github.io
```

## Development

Install the dependencies with `bun install --frozen-lockfile` before using the development commands.

```bash
bun run build              # create the extension archive in dist/
bun run setup              # reinstall the most recent archive locally
bun run all                # build and reinstall in one step

bun run start              # launch a nested GNOME Shell session
bun run start:multimonitor # launch a nested session with two virtual monitors

bun test                   # run the automated tests
bun run fmt-lint           # check formatting and lint rules
bun run fmt-lint:fix       # automatically fix formatting and lint issues
```

Run `bun run all` before testing changes in a nested GNOME Shell session. The nested multi-monitor session is useful for checking workspace behavior with **Workspaces on primary display only** enabled.

## Contributing

Contributions are welcome. The expected development flow is:

1. Fork the repository and create a focused branch from the latest default branch.
2. Install dependencies with `bun install --frozen-lockfile`.
3. Make your changes, keeping each pull request limited to one clear concern.
4. Run `bun test` and `bun run fmt-lint`. Fix any test failures, formatting issues, or lint errors.
5. Run `bun run all`, then test the extension in a nested GNOME Shell session with `bun run start` or `bun run start:multimonitor` as appropriate.
6. Commit the changes and open a pull request describing what changed, why it changed, and how it was tested.

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages:

```text
<type>: <short description>
```

Write the description in the imperative mood, keep it concise, and omit the trailing period. Common types include:

- `feat`: add user-facing functionality
- `fix`: correct a bug
- `docs`: update documentation only
- `refactor`: restructure code without changing behavior
- `style`: make formatting-only changes
- `test`: add or update tests
- `chore`: perform maintenance or release work

For example: `fix: preserve manually opened overview`. Use a commit body when the reason for a change or an important implementation detail is not clear from the subject alone.

## Credits

Foresight Reborn is a fork of [Foresight](https://github.com/pesader/gnome-shell-extension-foresight), created by [pesader](https://github.com/pesader). The original project was itself based on [Show Application View When Workspace Empty](https://github.com/fawtytoo/GnomeShellExtensions/tree/main/show_applications_instead_of_overview%40fawtytoo%20%283.38%E2%80%9343%29) by [fawtytoo](https://github.com/fawtytoo).

The visual assets retain the upstream project's credits: artwork derived from GNOME Snapshot, Snowglobe, GNOME Shell, Extension Manager, and Just Perfection.

## License

This project is licensed under the terms of the [GPL-3.0](./LICENSE)
